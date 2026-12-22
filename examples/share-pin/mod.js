// Share pin: copy a link to where you stand, and list the pins friends sent.
// Needs the Verified signature, and a link name added by the maintainer.

const root = asciiwraps.ui.panel();
const box = document.createElement('div');
box.style.cssText = 'position: fixed; right: 12px; top: 120px; width: 200px; padding: 6px;'
  + ' font: 12px monospace; color: #eee; background: rgba(0, 0, 0, 0.7);';
const button = document.createElement('button');
button.textContent = 'Copy link to here';
const message = document.createElement('div');
const list = document.createElement('div');
box.append(button, message, list);
root.appendChild(box);
for (const type of ['pointerdown', 'mousedown', 'click', 'wheel']) {
  box.addEventListener(type, event => event.stopPropagation());
}

// A region id such as "explore-p20-m11" is q 20, r -11 (p = plus, m = minus).
function hexOf(region) {
  const m = /^explore-([pm])(\d+)-([pm])(\d+)$/.exec(region || '');
  return m ? { q: (m[1] === 'm' ? -1 : 1) * Number(m[2]), r: (m[3] === 'm' ? -1 : 1) * Number(m[4]) } : null;
}

async function copyLink() {
  const s = asciiwraps.state.get();
  const hex = hexOf(s.region);
  if (!s.inWorld || !hex || !s.realm) { message.textContent = 'Not possible here.'; return; }
  // The keys must be exactly the fields in the manifest.
  await asciiwraps.share.copyLink({ name: 'My spot', ...hex, x: s.x, y: s.y, realm: s.realm });
  message.textContent = 'Link copied.';
}

async function draw() {
  const pins = (await asciiwraps.storage.get('pins')) || [];
  list.textContent = '';
  for (const pin of pins) {
    const line = document.createElement('div');
    line.textContent = `${pin.name}: q ${pin.q}, r ${pin.r}, x ${pin.x}, y ${pin.y}`;
    list.appendChild(line);
  }
}

async function keep(data) {
  const pins = (await asciiwraps.storage.get('pins')) || [];
  pins.push(data);
  await asciiwraps.storage.set('pins', pins.slice(-10));
  await draw();
}

const report = error => { message.textContent = error.message; console.warn('[share-pin]', error.message); };

// These two work only in the Verified copy; elsewhere they throw.
try {
  asciiwraps.share.onMessage(() => draw().catch(report));               // on-share.js saved one
  asciiwraps.share.onReceive(({ data }) => keep(data).catch(report));   // on-share.js did not run
  button.addEventListener('click', () => copyLink().catch(report));
} catch (error) {
  report(error);
}
draw().catch(report);
