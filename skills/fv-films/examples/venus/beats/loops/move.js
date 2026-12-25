// From Earth, Venus comes near, seems to stop and turn back, and goes on: five times in eight years.
const { arrive, clamp, mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { loops, name } = sky.JOINS;
const { LAP, MEET, NEAR } = sky;
const { close } = sky.layout();

if (cues.near.length !== NEAR.length)
  throw new Error(`beat.json: "near" needs ${NEAR.length} times, one for each close pass`);

// Slow through the first loop, then a rest, so that it is read. The others are quick between the
// loops and slow in them: the loop is what counts, not the way there.
const [first, ...others] = cues.near.map((at, i) => [at, NEAR[i], i ? 80 : 26]);
const [rest, on] = cues.rest;
const KEYS = [
  [0, ...loops.day],
  first,
  [rest, NEAR[0] + 0.07 * MEET, 6],
  [on, NEAR[0] + 0.075 * MEET, 6],
  ...others,
  [cues.closed.at(-1), NEAR.at(-1) + 34, 8], // the last loop closes, and Venus comes to rest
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

const TURN = NEAR[0] - 21; // Venus goes back from here for 42 days

sky.play((t) => {
  const day = dayAt(t);
  // Small as it is, the first loop is what all is about: the camera goes there and the rest is dark.
  const near = travel(t, 0.3, first[0] - 0.3) * (1 - travel(t, rest, on + 0.5));
  const speed = (dayAt(t + 0.01) - dayAt(t - 0.01)) / 0.02;
  const done = cues.closed.filter((at) => at <= t).length;
  return {
    day,
    stand: 1,
    path: [LAP + 0.07 * MEET, day],
    // Close, only the way through this one loop is there: it closes where it crosses itself.
    since: NEAR[0] - 38,
    old: 1 - travel(t, 0.2, 1.2) * (1 - travel(t, on + 0.1, on + 0.6)),
    zoom: loops.zoom[0] + close * near,
    // Where Venus turns, a line stays: against it one sees that Venus goes back.
    still: [TURN, travel(day, TURN - 6, TURN + 3) * (1 - travel(t, rest - 0.4, on))],
    x: aim[0] * near,
    y: aim[1] * near,
    sunlight: 0,
    // The line fades while it whirls.
    live: mix(1, 0.45, clamp((speed - 200) / 250)),
    // The dots show the way that is to come: weak, or the loops seem to be there before they are counted.
    beads: (1 - near) * mix(1, 0.3, travel(t, 0, first[0])),
    lines: 0.8 * (1 - near),
    // A loop gets thick, and has its number and its bell, when it closes and not before.
    loops: cues.closed.map((at) => arrive(t, at, at + 0.3)),
    // Who sees Venus turn back? We do, from here.
    names: [
      travel(t, first[0] - 0.9, first[0] - 0.5) * (1 - travel(t, rest - 0.2, rest + 0.1)),
      0,
      0,
    ],
    ground: 1,
    trace: 1 - 0.35 * travel(t, on, on + 0.6),
    count: done ? `${done} ${done > 1 ? "loops" : "loop"}` : " ",
  };
});
