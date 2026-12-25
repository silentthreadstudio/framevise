// From twelve lines to 730, and the rose that nobody drew. The camera moves back while time runs.
const { mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { rose, turn } = sky.JOINS;
const { LAP, EVERY, VENUS } = sky;
const HALF = [0.534 * LAP, 0.294 * LAP]; // the day at the fastest moment, and days in a second
const { tail } = sky.layout();

/** Time runs faster and faster, and comes to rest on the last line. */
function dayAt(t) {
  const rush = cues.full - 1.5;
  if (t < rush) return sky.between(t, 0, rush, rose.day, HALF);
  if (t < cues.full) return sky.between(t, rush, cues.full, HALF, [LAP, 26]);
  return sky.between(t, cues.full, dur, [LAP, 26], turn.day);
}

sky.play((t) => {
  const day = dayAt(t);
  const go = (key) => sky.between(t, 0, cues.back, rose[key], turn[key] ?? [0, 0]);
  return {
    day,
    path: [Math.max(tail, day - VENUS.year), day],
    zoom: go("zoom"),
    x: go("x"),
    y: go("y"),
    // How many days a line takes to grow: many while time runs, few when it rests.
    pen: mix(4, 24, travel(t, 0, 1.5) * (1 - travel(t, cues.full - 1, cues.full))),
    // The newest lines shine. When the rose is whole, no line is newer than another.
    fresh: 1 - travel(t, cues.full, cues.full + 1),
    names: [0, 0, travel(t, 0.3, 0.7) * (1 - travel(t, 1.9, 2.3))],
    live: travel(t, cues.full, cues.full + 0.4),
    blur: day - dayAt(t - 1 / 60),
    count: `${(EVERY * Math.floor(Math.min(day, LAP) / EVERY)).toLocaleString("en-US")} days`,
  };
});
