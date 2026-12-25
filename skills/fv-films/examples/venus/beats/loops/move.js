// From Earth, Venus comes near, stops, turns back and goes on: five times in eight years.
const { spring } = fvMotion;
const { cues, dur } = sky.times();
const { loops, name } = sky.JOINS;
const { LAP, NEAR } = sky;

// Slow at the first loop, so that it is understood; then quick; and slow again at the last.
const last = NEAR.length - 1;
const speed = (i) => (i === 0 ? 34 : i === last ? 30 : i === Math.floor(last / 2) ? 420 : 330);
if (cues.near.length !== NEAR.length)
  throw new Error(`beat.json: "near" needs ${NEAR.length} times, one for each close pass`);
const KEYS = [
  [0, ...loops.day],
  ...cues.near.map((at, i) => [at, NEAR[i], speed(i)]),
  [dur, ...name.day],
];
function dayAt(t) {
  const i = Math.max(
    1,
    KEYS.findIndex(([at]) => at > t),
  );
  const key = t >= dur ? KEYS.length - 1 : i;
  return fvMotion.glide(t, KEYS[key - 1], KEYS[key]);
}

sky.play((t) => {
  const day = dayAt(t);
  const done = cues.near.filter((at) => at <= t).length;
  return {
    day,
    stand: 1,
    path: [LAP - 150, day],
    zoom: loops.zoom[0],
    live: 1,
    beads: 1,
    lines: 0.8,
    passes: cues.near.map((at) => spring(t - at, 2.6, 0.5)),
    count: done ? `${done} ${done > 1 ? "loops" : "loop"}` : " ",
  };
});
