// Runs in the game's own page each time it loads, and again if the mod is
// switched back on. It must be safe to run twice.
(() => {
  if (window.__clockHighlight) return;
  const root = document.documentElement;
  root.classList.add('clock-highlight');
  window.__clockHighlight = {
    // pageOff calls this when the mod is switched off: undo everything here.
    stop() {
      root.classList.remove('clock-highlight');
      delete window.__clockHighlight;
    },
  };
})();
