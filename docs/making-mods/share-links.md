# Share links

A share link lets one player send another a small piece of data for your mod, such as a waypoint.
The other player clicks the link, the app asks them, and your mod receives it.

Share links work only for **Verified** mods: not unsigned ones, and not ones signed on your own PC.
The maintainer also has to add your mod's short link name before links can be made. So ask for
signing when your mod is ready, and say that it shares.

The complete example is [share-pin](../../examples/share-pin/mod.js).

## 1. Describe what you share

Add `share` to the [manifest](manifest.md). The mod needs `main`, and its `id` may hold only
lower-case letters, digits and `-`.

```json
{
  "format": 1,
  "id": "old-places",
  "name": "Old places",
  "version": "1.0.0",
  "author": "you",
  "main": "mod.js",
  "share": {
    "noun": "place",
    "button": "Add place",
    "fields": [
      { "key": "name", "label": "Name", "type": "text", "max": 40 },
      { "key": "x", "label": "X", "type": "int", "min": -1024, "max": 1024 },
      { "key": "note", "label": "Note", "type": "text", "max": 120, "optional": true }
    ]
  }
}
```

| In `share` | Meaning |
|---|---|
| `noun` | What one thing is called, 1 to 24 characters ("shared a place with you"). |
| `button` | The button that accepts it, 1 to 24 characters. |
| `fields` | 1 to 12 fields. |
| `map` | Optional: [show it on a map](#show-it-on-a-map). |
| `handler` | Optional: [a script for when the game is closed](#accept-links-when-the-game-is-closed). |

Each field:

| Key | Meaning |
|---|---|
| `key` | 1 to 24 letters and digits, starting with a lower-case letter. Each once. |
| `label` | 1 to 32 characters, shown to the player. |
| `type` | `text`, `int` (whole number), `number` or `bool` (`true` or `false`). |
| `optional` | `true` if a link may leave it out. |
| `max` (text) | 1 to 200 characters, 200 if left out. |
| `options` (text) | 1 to 32 texts. The value must be one of them. |
| `min`, `max` (`int`, `number`) | Optional limits. |

No other keys are allowed.

## 2. Make links

```js
const pin = { name: 'Old mill', x: 120 };

async function shareIt() {
  await asciiwraps.share.copyLink(pin);                 // puts the link on the clipboard
  const url = await asciiwraps.share.link(pin);         // or just get it
  console.log('[old-places]', url);
}
```

Call it from a button. `data` must hold exactly your fields (optional ones may be missing), and
text may not hold control or invisible characters. It fails if the data doesn't fit, if the mod
has no link name yet, or if the link would be too long (1500 characters of data). `copyLink` works
at most once a second.

A link looks like `https://asciiwraps.com/uri/<name>/#...`. The name never changes, so old links
keep working after updates. The page shows what the link is and has a button that opens the app.

The app adds the player's character name as the sender. It leaves the name out if it has other
characters than Latin letters, digits, spaces, `_` and `-`.

> [!WARNING]
> Anyone can write any sender name into a link. Never trust it.

## 3. Receive

```js
const stop = asciiwraps.share.onReceive(({ from, data }) => {
  console.log('[old-places] got', data.name, 'from', from || 'someone');
});
```

`from` is the sender's name or `null`. `data` can't be changed. Call `onReceive` when your mod
starts. In a mod that isn't Verified it fails at once, so put it in `try { } catch { }` if your
mod should still work unsigned.

What the player sees:

- A box: "(name) shared a place with you", your mod's name, each field as **Label: value**, your
  button and **Cancel**. Nothing reaches your mod unless they press your button.
- Your mod must be installed, on and Verified. Otherwise the player is told why.
- If the game is closed or your mod isn't listening yet, the item waits. It is handed over the
  next time your mod calls `onReceive`. Up to 50 wait for each mod. Items that no longer fit your
  fields are dropped.
- If the app isn't running, the link opens only this box, then the app closes again.
- One box shows at a time. A few more links wait; extra ones are dropped.

## Show it on a map

`map` names four of your fields, so the web page and the box can show the spot:

```json
{
  "format": 1,
  "id": "old-places",
  "name": "Old places",
  "version": "1.1.0",
  "author": "you",
  "main": "mod.js",
  "share": {
    "noun": "place",
    "button": "Add place",
    "fields": [
      { "key": "q", "label": "Region Q", "type": "int" },
      { "key": "r", "label": "Region R", "type": "int" },
      { "key": "x", "label": "X", "type": "int" },
      { "key": "y", "label": "Y", "type": "int" },
      { "key": "realm", "label": "Realm", "type": "text", "max": 2 }
    ],
    "map": { "q": "q", "r": "r", "x": "x", "y": "y", "realm": "realm" }
  }
}
```

- `q`, `r`, `x` and `y` are required in `map`, and the fields they name can't be optional.
- `q` and `r` are whole numbers: the region. `explore-p20-m11` is q 20, r -11.
- `x` and `y` (`int` or `number`) are metres from the region's middle, as
  [`state`](api.md#asciiwrapsstate) gives them. The spot must be inside the region's hexagon
  (736 m from the middle to each side).
- `realm` is optional. It names a required `text` field that holds `eu`, `na` or `ap`.

## Accept links when the game is closed

A **handler** is one more script that runs each time a player accepts a link, even with the game
closed. Name it in `share`, as `"handler": "on-share.js"`. It must be its own file.

```js
// on-share.js
asciiwraps.share.onSignal(async ({ from, data, gameOpen }) => {
  const pins = (await asciiwraps.storage.get('pins')) || [];
  pins.push({ ...data, from });
  await asciiwraps.storage.set('pins', pins);
  if (gameOpen) await asciiwraps.game.post({ added: data });   // tell the running mod
});
```

```js
// mod.js: what the handler posted while the game was open
asciiwraps.share.onMessage(message => console.log('[old-places]', message.added.name));
```

The handler has only:

| Call | Meaning |
|---|---|
| `asciiwraps.id` | Your mod's id. |
| `asciiwraps.share.onSignal(fn)` | `fn` gets `{ from, data, gameOpen }`. Call `onSignal` once, at the top of the file. |
| `asciiwraps.storage` | The same saved data as in the game. |
| `asciiwraps.game.open` | `true` if the game is open with your mod running. |
| `asciiwraps.game.post(message)` | Sends a JSON value to the running mod. At most 64 KB, 32 per run. Fails if the game is closed. |

- No network, files, frames, workers or `eval`.
- It has 5 seconds. It is done when `fn` returns, or its promise finishes.
- With a handler, the item goes to the handler, not to `onReceive`. If the handler fails or takes
  too long, the item goes to `onReceive` instead and the player is told. Nothing is lost.
- With the game closed, save what the game should show, and read it when your mod starts.
- Messages sent before your mod listens wait (at most 16).
- Its console lines go to the app's own output, the first 50 only.

Next: [Changing the game's code](game-code.md)
