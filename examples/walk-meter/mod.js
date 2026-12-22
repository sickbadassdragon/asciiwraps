// Walk meter: the main script reads your position and draws; the worker adds up.
// A worker is a second script that runs on its own, so heavy work there does
// not slow the game. (Adding up distances is not heavy. It is here to show how.)

const root = asciiwraps.ui.panel();
const box = document.createElement('div');
box.style.cssText = 'position: fixed; right: 12px; top: 36px; padding: 2px 6px;'
  + ' font: 12px monospace; color: #e8e8e8; background: rgba(0, 0, 0, 0.6);';
box.textContent = 'Walked: ...';
root.appendChild(box);

const worker = asciiwraps.worker();

// From the worker to here.
worker.onmessage = event => { box.textContent = `Walked: ${event.data.total} m`; };

// From here to the worker. It has no asciiwraps.state, so send what it needs.
function send(s) {
  if (s.inWorld) worker.postMessage({ region: s.region, x: s.x, y: s.y });
}
send(asciiwraps.state.get());
asciiwraps.state.subscribe(send);
