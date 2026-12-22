// Place notes: type a note, press Save, and it is kept with your region.
// Shows: saving data, a panel with a button, and a text box that works in the game.

// ---- the text box ----
// The game listens for keys. It leaves you alone while you type in a normal
// text box, but it cannot see inside a mod's panel. So the text box goes
// straight onto the page, not into the panel.
const input = document.createElement('input');
input.placeholder = 'A note about this place';
input.maxLength = 80;
input.style.cssText = 'position: fixed; left: 12px; top: 120px; width: 220px; box-sizing: border-box;'
  + ' font: 12px monospace; color: #eee; background: #222; border: 1px solid #888; z-index: 2147483001;';
document.documentElement.appendChild(input);

// ---- the panel ----
const root = asciiwraps.ui.panel();
const box = document.createElement('div');
box.style.cssText = 'position: fixed; left: 12px; top: 146px; width: 220px; padding: 6px; box-sizing: border-box;'
  + ' font: 12px monospace; color: #eee; background: rgba(0, 0, 0, 0.7);';
const button = document.createElement('button');
button.textContent = 'Save note';
const list = document.createElement('div');
box.append(button, list);
root.appendChild(box);

// Keep clicks and keys on the mod's own parts away from the game.
for (const part of [box, input]) {
  for (const type of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel', 'keydown', 'keyup', 'keypress']) {
    part.addEventListener(type, event => event.stopPropagation());
  }
}

// ---- the notes ----
let notes = [];

function draw() {
  list.textContent = '';
  for (const note of notes) {
    const line = document.createElement('div');
    // textContent, never innerHTML: a note is just text.
    line.textContent = `${note.region}: ${note.text}`;
    list.appendChild(line);
  }
}

async function save() {
  const text = input.value.trim();
  if (!text) return;
  const where = asciiwraps.state.get();
  notes.unshift({ text, region: where.region || 'not in the world' });
  notes = notes.slice(0, 8);                       // keep the newest 8
  input.value = '';
  draw();
  await asciiwraps.storage.set('notes', notes);    // kept after the game closes
}

const report = error => console.warn('[place-notes]', error.message);
button.addEventListener('click', () => save().catch(report));
input.addEventListener('keydown', event => { if (event.key === 'Enter') save().catch(report); });

// Load what was saved last time. get() gives undefined the first time.
asciiwraps.storage.get('notes').then(saved => {
  notes = saved || [];
  draw();
}).catch(report);
