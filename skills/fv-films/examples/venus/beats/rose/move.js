// From twelve lines to 730, and the rose that nobody drew. The camera moves back while time runs.
const { mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { rose, turn } = sky.JOINS;
const { LAP, LIGHT, EVERY, VENUS } = sky;
const HALF = [0.534 * LAP, 0.294 * LAP]; // the day at the fastest moment, and days in a second
const { tail } = sky.layout();

/** Time runs faster and faster, and stops on the last line, as the counter does. */
function dayAt(t) {
  const rush = cues.full - 1.5;
  if (t < rush) return sky.between(t, 0, rush, rose.day, HALF);
  return sky.between(t, rush, cues.full, HALF, turn.day);
}

sky.play((t) => {
  const day = dayAt(t);
  const rest = {
    x: [0, 0],
    y: [0, 0],
    zoom: [turn.zoom[0] - turn.zoom[1] * (dur - cues.back), turn.zoom[1]],
  };
  const go = (key) => sky.between(t, 0, cues.back, rose[key], rest[key]);
  return {
    day,
    path: [Math.max(tail, day - VENUS.year), day],
    zoom: go("zoom"),
    x: go("x"),
    y: go("y"),
    // How many days a line takes to grow: many while time runs, few when it rests.
    pen: mix(4, 24, travel(t, 0, 1.5) * (1 - travel(t, cues.full - 1, cues.full))),
    // The newest lines shine. When the rose is whole, the planets stand, and the light goes on
    // through the lines once more: the end of the film shows it again, in two figures.
    sweep: t < cues.full ? undefined : LAP + LIGHT * (t - cues.full),
    fresh: mix(1, 0.3, travel(t, cues.full, cues.full + 0.5)) * (1 - travel(t, dur - 1, dur)),
    // While time runs, the lines lead. The planets are only there to say who draws.
    planets: 1 - 0.6 * travel(t, 1, 1.8) * (1 - travel(t, cues.full - 0.8, cues.full)),
    names: [0, 0, 1 - travel(t, cues.sun - 0.4, cues.sun)],
    live: travel(t, 0.2, 0.8), // one line from planet to planet: it is what makes the rose
    blur: day - dayAt(t - 1 / 60),
    count: `${(EVERY * Math.floor(Math.min(day, LAP) / EVERY)).toLocaleString("en-US")} days`,
  };
});
