# Your first mod

You will make a small box that shows your region and position. You need the Asciiwraps app and a
text editor. Notepad works.

## 1. Make two files

Make a new folder. Put these two files in it.

`manifest.json` tells the app what your mod is:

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

`mod.js` is the program:

```js
// A panel is your own layer on top of the game.
const root = asciiwraps.ui.panel();
const box = document.createElement('div');
box.style.cssText = 'position: fixed; right: 12px; top: 12px; padding: 2px 6px;'
  + ' font: 12px monospace; color: #e8e8e8; background: rgba(0, 0, 0, 0.6);';
root.appendChild(box);

// s is the "state": what you can see on screen, as plain values.
function show(s) {
  box.style.display = s.inWorld ? '' : 'none';
  box.textContent = s.inWorld ? `${s.region}  x ${s.x}  y ${s.y}` : '';
}

show(asciiwraps.state.get());          // once, for how things are now
asciiwraps.state.subscribe(show);      // then every time something changes
```

`asciiwraps` is the one object your mod is given. Everything it can do is on it.

## 2. Pack them

A `.asciimod` file is a zip with another ending.

1. Select both files (not the folder around them).
2. Right-click and choose **Compress to ZIP file**.
3. Rename the zip to `where-am-i.asciimod`. If you can't see file endings, turn on
   **View > Show > File name extensions** in File Explorer.

## 3. Install and turn it on

1. In the launcher, press **Themes and mods…**. In the game, press **Ctrl+Shift+M** and choose
   **Mods > Configure themes and mods...**.
2. Under **Settings**, turn on **Allow unsigned mods** and confirm. Your mod is unsigned.
3. Press **Add files…** and pick `where-am-i.asciimod`. You can also drop the file onto the game
   window.
4. Read the box and press **Install**. Then turn the mod on: press **Turn on...**, or
   **Enable** next to the mod. Press **Turn on anyway**. This step is the **approval**.
5. If the game was open, press **Reload the game** (or **Restart now**, if the app asks for that).

Enter the world. Your box is in the top right corner.

## 4. See errors

The released app has no developer console window. To read your mod's messages, start the app
with logging on.

1. Close Asciiwraps completely.
2. Open **Command Prompt** and run this, with the path to your copy of the app:

   ```bat
   "C:\path\to\Asciilands Desktop.exe" --enable-logging=file --log-file="%USERPROFILE%\Desktop\mod-log.txt"
   ```

3. Play, then open `mod-log.txt` on your desktop and search for your mod's id.

`console.log` and `console.warn` from your mod go into that file. Put your id in front, so you
can find your lines:

```js
console.log('[where-am-i] started');
```

A crash while your mod starts is logged as `[asciimod where-am-i] failed to start:`. The log
also holds the game's own messages, so share only your mod's lines.

> [!TIP]
> While you work, you can also show errors on screen:
> `doSomething().catch(error => { box.textContent = error.message; });`

A typing mistake that stops the file from being read at all is reported when you install it:
`mod.js has a syntax error: ...`.

## 5. Change it

Change `mod.js`, make the zip again and add it again. The new copy replaces the old one. Because
it changed, it is switched off until you turn it on and approve it again. Then reload the game.

If you change the `id`, it is a different mod. The app may then ask for a restart.

## Next steps

### Save something

`asciiwraps.storage` keeps data for your mod, also after the game closes. It takes time to answer,
so use `await`.

```js
async function countStarts() {
  const before = (await asciiwraps.storage.get('starts')) || 0;
  await asciiwraps.storage.set('starts', before + 1);
  console.log('[where-am-i] started', before + 1, 'times');
}
countStarts().catch(error => console.warn('[where-am-i]', error.message));
```

The full example with a button and a text box is [notes](../../examples/notes/mod.js).

### Add a key

This hides and shows the box with Alt+K. It goes at the end of `mod.js`.

```js
let hidden = false;
window.addEventListener('keydown', event => {
  if (event.altKey && event.code === 'KeyK' && !event.repeat) {
    event.preventDefault();
    hidden = !hidden;
    root.host.style.display = hidden ? 'none' : 'block';
  }
});
```

Pick keys the game doesn't use. If you add a button to a panel, stop its clicks from also
reaching the game, as the [notes example](../../examples/notes/mod.js) does.

### Read the public API

The game has a public API: web addresses that give out public information about the world. Every
mod may read it.

```js
async function readTowns() {
  const answer = await asciiwraps.net.fetch('https://api.asciilands.io/v1/public/towns');
  if (answer.status !== 200) return;
  const data = JSON.parse(answer.text);
  console.log('[where-am-i]', Object.keys(data));
}
readTowns().catch(error => console.warn('[where-am-i]', error.message));
```

See [the rules for the public API](api.md#the-games-public-api) before you read it often.

Next: [The manifest](manifest.md)
