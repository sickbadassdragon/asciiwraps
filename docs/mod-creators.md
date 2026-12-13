# Making mods for Asciiwraps

A guide for people who want to make a mod. The exact rules for every file and field are in
[script-mod-format.md](script-mod-format.md); themes and sound packs have their own guides,
[theme-format.md](theme-format.md) and [sound-pack-format.md](sound-pack-format.md), and need no
code at all.

## The house rules

The game's developer allows client-side mods, including ones that change how the game plays.
Two things are never allowed, signed or not:

- **AFK resource automation**: anything that gathers, crafts, trades or fights for the player
  while they aren't playing.
- **Harming the game's economy**: duplication, money glitches, or anything else that creates
  items or currency the game didn't give out.

A mod that does either is never signed, and is removed from the mod list if it was.

## What kind of mod?

| You want to... | Make a | Code? | Who can run it |
|---|---|---|---|
| Change colours, fonts, the menu's look | Theme (`.theme`) | No | Everyone |
| Change the game's sounds | Sound pack (`.asciisound`) | No | Everyone |
| Show your own display over the game, use the player's position, call the game's public API | Script mod (`.asciimod`), format 1 | Yes | Unsigned: players who turn on **Allow unsigned mods** and approve it. Verified: everyone |
| Talk to your own server | Script mod with `network` | Yes | Verified only |
| Change the game's own scripts (optimizations, new rendering) | Script mod, format 2 | Yes | Verified only |

Start unsigned. When it works and you want everyone to have it, ask for it to be signed
([Getting your mod signed](#getting-your-mod-signed)).

## Your first mod in five minutes

1. Make a folder with two files.

   `manifest.json`:

   ```json
   {
     "format": 1,
     "id": "where-am-i",
     "name": "Where am I",
     "version": "1.0.0",
     "author": "you",
     "description": "Shows your region and position in the top right corner.",
     "main": "mod.js"
   }
   ```

   `mod.js`:

   ```js
   const root = asciiwraps.ui.panel();
   const line = document.createElement('div');
   line.style.cssText = 'position: fixed; right: 12px; top: 12px; padding: 2px 6px;'
     + ' font: 12px monospace; color: #e8e8e8; background: rgba(0, 0, 0, 0.6);';
   root.appendChild(line);

   function show(s) {
     line.textContent = s.inWorld ? `${s.region}  x ${s.x}  y ${s.y}` : '';
     line.style.display = s.inWorld ? '' : 'none';
   }
   show(asciiwraps.state.get());
   asciiwraps.state.subscribe(show);
   ```

2. Zip the two files, with no folder inside the zip, and rename the zip `where-am-i.asciimod`.
3. In the launcher, open **Themes and mods**, turn on **Allow unsigned mods**, and use
   **Add files...** (or drop the file onto the game window).
4. Switch the mod on, approve it, and reload the game.

While you work on it, change the files, make the zip again and add it again: the new copy
replaces the old one and asks for approval again. Errors show in the game window's console
(Ctrl+Shift+I) with `[asciimod where-am-i]` in front.

## What your mod gets

Everything is on the `asciiwraps` object:

| | What it does |
|---|---|
| `asciiwraps.state.get()` / `.subscribe(fn)` | The player's region, position (metres from the region's centre), whether they are in the world, the theme in use, the world time and day period, the camera view (play, telescope or free camera), whether they are indoors, whether the game's menu is open, and the window size. Only what is on screen already. Updated up to 4 times a second. |
| `asciiwraps.storage` | Your mod's own saved data: `get`, `set`, `remove`, `keys`, `clear` (async, JSON values, keys up to 128 characters, 256 KB per mod). Kept when your mod is switched off or updated, deleted with it. Every mod has it, signed or not. |
| `asciiwraps.ui.panel()` | A layer over the game for your own display. Your styles don't leak into the game, and the game's don't leak into yours. |
| `asciiwraps.net.fetch(url)` | The game's public API for every mod (below); your own servers for Verified mods. |
| `asciiwraps.net.socket(url)` | WebSockets to your own servers (Verified mods only). |
| `asciiwraps.worker()` | A Web Worker for heavy work, with the same `net` and `storage` functions. |
| `asciiwraps.id`, `asciiwraps.signed` | Your mod's id, and whether it is Verified. |

Your mod runs in its own isolated world: it can't see the game's variables or call its
functions, and the browser's own `fetch`, `XMLHttpRequest`, `WebSocket` and the like are taken
away. Use `asciiwraps.net` instead.

## The game's public API

Every mod, **signed or not**, may read the game's public API:

```js
const r = await asciiwraps.net.fetch('https://api.asciilands.io/v1/public/<endpoint>');
if (r.status === 200) {
  const data = JSON.parse(r.text);
  // ...
}
// r.cached is true when the answer came from the shared cache
```

Replace `<endpoint>` with one of the game's public endpoints (listed at https://asciilands.io/api,
for example `towns`). Each region has its own host:

| Host | Region |
| --- | --- |
| `api.asciilands.io` | Europe |
| `api-na.asciilands.io` | North America |
| `api-ap.asciilands.io` | Asia Pacific |

The rules:

- **Only** `https://<host>/v1/public/...` on those three hosts. Nothing else on the game's servers,
  and for an unsigned mod nothing else at all. Paths with `..`, a backslash or an encoded `/`, `\`
  or `.` are refused. The old address `https://asciilands.io/api/v1/public/...` doesn't work (the
  game's site answers 404 there); the app refuses it and the error names the right one.
- A Verified mod can't list these hosts in its manifest's `network`: the public API is reached
  this way only, with the same rules for every mod.
- **GET only**, no body. Your headers are not sent (the app sends `Accept: application/json`),
  and no cookies: the request is never made as the logged-in player.
- **Shared cache, 15 to 60 seconds.** Answers are kept by their full URL, host and query included,
  for as long as the API says (its `max-age`, usually 60 s), but at least 15 and at most 60
  seconds. If any mod asked for the same URL in that time, you get that answer at once, and it
  doesn't count against your limit. Two mods asking at the same moment share one request. The
  same path on two hosts is two different answers; you never get another region's.
- **3 requests every 5 seconds** per mod that aren't answered from the cache. The 4th is refused,
  and the error says how long to wait.
- **All mods together: 8 requests every 10 seconds and 25 every minute** that aren't answered
  from the cache, so the player stays under the game's own limit (10 every 10 seconds, 30 a
  minute). Over that, requests are refused with how long to wait.
- **429:** if the API answers "too many requests", nothing more goes to that host from any mod
  for 10 seconds (or as long as it asks, at most a minute); the other two hosts aren't affected.
- Poll each URL once a minute or less: the API's own answers only change that often.
- Answers over 2 MB are refused. Redirects are not followed.

Tips:

- Use the same URL as other mods where you can, with the same query in the same order, so the
  cache helps everyone.
- Catch errors: the player may be offline, and the promise rejects with the reason.

## Talking to your own server (Verified mods)

List each address in the manifest, as an origin only:

```json
"network": ["https://api.example.com", "wss://live.example.com"]
```

A Verified mod can then `fetch` (any method, up to 1 MB body, 10 MB answer) and open sockets to
those addresses. Never to the game's own servers (other than the public API above), never to local
or private addresses. The player sees the list when they approve the mod.

## Changing the game's own code (Verified mods)

Format 2 mods can patch the game's scripts as they load, and add a script and stylesheet to the
game's own page. That's how the optimizations and Far terrain work. It's powerful, it breaks when
the game updates, and only Verified mods may do it. Read
[Format 2](script-mod-format.md#format-2-type-and-game-code) and look at `builtin-mods/` in the
source before you start.

## Writing a good description

Players read the description in a list. Keep it to one short sentence that says what the mod
does for them, not how it works:

- Good: "See distant land, towns and the night sky beyond your region through the telescope."
- Not this: "Hooks the mesh pass to render a 60 km heightfield via the GPU renderer."

**Details** can say more: keys, settings, what it needs. Put measurements, internals and version
history in your own docs.

## Getting your mod signed

Signed mods show **Verified**, run without **Allow unsigned mods**, may use `network` and format 2,
and can be listed in the mod list so players find them under **Browse mods** and get updates on
their own.

To ask, send the maintainer your mod folder (the manifest and the files it names) and a few lines
on what it does. Before it's signed, it is read in full. It won't be signed if it:

- breaks a house rule above;
- clicks, types or plays for the player, or puts its own `<script>` into the game's page;
- sends anything about the player anywhere they wouldn't expect;
- is obfuscated or minified so it can't be read.

Every new version is read and signed again. Any change to a signed file breaks the signature, and
the app then refuses the file.

## Signing on your own PC (developer mode)

To try a mod that needs what only signed mods get (`network`, format 2 game code) without
sending it to the maintainer first, sign it with your own PC's key. A mod signed this way runs
only on that PC.

1. Open **Recommended settings** and tick **Developer mode** at the top right. Read the box and
   choose **Turn on**.
2. In **Themes and mods**, at the very bottom, **Developer** > **Copy signing key**. Read the
   warning and choose **Copy key**.
3. Paste the key into a new text file only you can read, for example `C:\Users\you\my-key.pem`.
4. Sign your mod folder from the asciiwraps source folder:

   ```
   set ASCIIWRAPS_MOD_KEY=C:\Users\you\my-key.pem
   npm run sign-mod -- <your mod folder>
   ```

   It says "signed with a device key, not the official one", and writes `<id>-<version>.asciimod`.
5. Install that file with **Add files...** and turn it on. It shows **Signed on this device**.

- It runs only on the PC whose key signed it, and only while Developer mode is on there. Turning
  Developer mode off stops it. On anyone else's PC the signature doesn't match, and the file is
  refused.
- **Never share this key**, and never send the key file with your mod. Anyone who has it can make
  mods that run on your PC with full access: read and change the game page, act in the game as
  you, send data to any address the mod lists, and change the game's code. Anyone who asks you for
  it is trying to take over your game.
- If the key may have been seen by anyone, use **Make a new key**. Every mod signed with the old
  key stops running; sign your own mods again.
- To share your mod with others, have it signed by the maintainer ([above](#getting-your-mod-signed)).

## When the game updates

Format 1 mods only see `asciiwraps.state`, so they keep working when the game changes. Format 2
mods patch exact text in the game's scripts; when that text changes, the patch is skipped, and
the mod needs a new version.

## Removed mods

The maintainer can remove a mod from the mod list. Players then lose it at their next start and
can't download it again, with the reason shown under **Logs**. This is for mods that broke a
rule or turned out to be harmful.
