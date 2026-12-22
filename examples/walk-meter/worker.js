// The worker. It has asciiwraps.net and asciiwraps.storage, but no state and no panel.

let last = null;      // the position before this one
let total = 0;        // metres
let ready = false;

asciiwraps.storage.get('total').then(saved => {
  total += saved || 0;
  ready = true;
});

onmessage = event => {
  const now = event.data;
  // Positions are measured from the middle of each region, so only compare
  // two in the same region. A jump of more than 20 m is travel, not walking.
  if (last && last.region === now.region) {
    const step = Math.hypot(now.x - last.x, now.y - last.y);
    if (step <= 20) total += step;
  }
  last = now;
  postMessage({ total: Math.round(total) });
  if (ready) asciiwraps.storage.set('total', total);
};
