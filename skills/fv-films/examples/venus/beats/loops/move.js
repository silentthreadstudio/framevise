// From Earth, Venus comes near, seems to stop and turn back, and goes on: five times in eight years.
const { clamp, mix, spring, travel } = fvMotion;
const { cues, dur } = sky.times();
const { loops, name } = sky.JOINS;
const { LAP, MEET, NEAR } = sky;
const { close } = sky.layout();

if (cues.near.length !== NEAR.length)
  throw new Error(`beat.json: "near" needs ${NEAR.length} times, one for each close pass`);

// Slow through the first loop, then a rest, so that it is read. The others are quick between the
// loops and slow in them: the loop is what counts, not the way there.
const [first, ...others] = cues.near.map((at, i) => [at, NEAR[i], i ? 110 : 26]);
const [rest, on] = cues.rest;
const KEYS = [
  [0, ...loops.day],
  first,
  [rest, NEAR[0] + 0.07 * MEET, 6],
  [on, NEAR[0] + 0.075 * MEET, 6],
  ...others,
  [dur, ...name.day],
];
function dayAt(t) {
  const next = KEYS.findIndex(([at]) => at > t);
  const i = next < 0 ? KEYS.length - 1 : Math.max(1, next);
  return fvMotion.glide(t, KEYS[i - 1], KEYS[i]);
}

// The place between Earth and the first loop: there the camera looks, seen from Earth.
const [ground, there] = sky.lineOf(NEAR[0]);
const aim = there.map((v, i) => 0.7 * (v - ground[i]));

sky.play((t) => {
  const day = dayAt(t);
  // Small as it is, the first loop is what all is about: the camera goes there and the rest is dark.
  const back = 1 - travel(t, rest, on + 0.5);
  const near = travel(t, 0.3, first[0] - 0.3) * back;
  const speed = (dayAt(t + 0.01) - dayAt(t - 0.01)) / 0.02;
  const done = cues.closed.filter((at) => at <= t).length;
  return {
    day,
    stand: 1,
    // Its way begins just before the loop: so the loop is whole, and closes where it crosses itself.
    path: [Math.min(day, mix(LAP + 0.07 * MEET, NEAR[0] - 38, travel(t, 0, 1.4) * back)), day],
    zoom: loops.zoom[0] + close * near,
    x: aim[0] * near,
    y: aim[1] * near,
    // Only Venus is to be followed: the Sun goes, and the line fades while it whirls.
    sunlight: 1 - travel(t, 0, 0.8),
    live: mix(1, 0.12, clamp((speed - 200) / 250)),
    beads: 1 - near,
    lines: 0.8 * (1 - near),
    // A loop gets its small mark, its number and its bell when it closes, not before.
    passes: cues.closed.map((at) => 0.6 * spring(t - at, 2.6, 0.5)),
    count: done ? `${done} ${done > 1 ? "loops" : "loop"}` : " ",
  };
});
