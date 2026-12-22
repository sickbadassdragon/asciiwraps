// Runs once each time a player accepts a link, even when the game is closed.
// Call onSignal straight away, at the top of the file.
asciiwraps.share.onSignal(async ({ data, gameOpen }) => {
  const pins = (await asciiwraps.storage.get('pins')) || [];
  pins.push(data);
  await asciiwraps.storage.set('pins', pins.slice(-10));
  // Tell the running mod to draw its list again.
  if (gameOpen) await asciiwraps.game.post({ added: true });
});
