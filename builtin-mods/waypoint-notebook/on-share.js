/* Runs once each time the player accepts a waypoint link, even with the game closed: leaves the waypoint in the mod's
   storage under a key of its own ("shared:<time>-<random>"), then tells the running mod, which moves it into its list
   (mod.js takeShared). One key each, so nothing is lost if both write at the same moment. */
asciiwraps.share.onSignal(async ({ data, gameOpen }) => {
  await asciiwraps.storage.set('shared:' + Date.now() + '-' + Math.random().toString(36).slice(2, 10), { data });
  if (gameOpen) await asciiwraps.game.post({ shared: true });
});
