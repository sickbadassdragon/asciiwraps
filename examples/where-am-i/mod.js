// Where am I: a small box that shows your region and position.

// A panel is your own layer on top of the game.
const root = asciiwraps.ui.panel();
const box = document.createElement('div');
box.style.cssText = 'position: fixed; right: 12px; top: 12px; padding: 2px 6px;'
  + ' font: 12px monospace; color: #e8e8e8; background: rgba(0, 0, 0, 0.6);';
root.appendChild(box);

// s is the "state": what you can see on screen, as plain values.
function show(s) {
  // Outside the world (title screen, loading) there is no position, so hide the box.
  box.style.display = s.inWorld ? '' : 'none';
  box.textContent = s.inWorld ? `${s.region}  x ${s.x}  y ${s.y}` : '';
}

show(asciiwraps.state.get());          // once, for how things are now
asciiwraps.state.subscribe(show);      // then every time something changes
