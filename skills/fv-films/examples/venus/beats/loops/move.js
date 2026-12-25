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
const [first, ...others] = cues.near.map((at, i) => [at, NEAR[i], i ? 110 : 45]);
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

sky.play((t) => {
  const day = dayAt(t);
  const speed = (dayAt(t + 0.01) - dayAt(t - 0.01)) / 0.02;
  const done = cues.near.filter((at) => at <= t).length;
  return {
    day,
    stand: 1,
    path: [LAP - 150, day],
    // The camera comes close for the first loop: small as it is, it is what all is about.
    zoom: loops.zoom[0] + close * travel(t, 0.3, first[0] - 0.2) * (1 - travel(t, rest, on + 0.45)),
    // Only Venus is to be followed: the Sun is dim, and the line fades while it whirls.
    sunlight: mix(1, name.sunlight, travel(t, 0, 0.8)),
    live: mix(1, 0.12, clamp((speed - 200) / 250)),
    beads: 1,
    lines: 0.8,
    passes: cues.near.map((at) => spring(t - at, 2.6, 0.5)),
    count: done ? `${done} ${done > 1 ? "loops" : "loop"}` : " ",
  };
});
