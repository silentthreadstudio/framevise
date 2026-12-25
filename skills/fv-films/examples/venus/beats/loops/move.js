// From Earth, Venus comes near, seems to stop and turn back, and goes on: five times in eight years.
const { arrive, clamp, mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { loops, name } = sky.JOINS;
const { CLOSES, LAP, MEET, NEAR } = sky;
const { close } = sky.layout();

if (cues.near.length !== NEAR.length || cues.closed.length !== NEAR.length)
  throw new Error(`beat.json: "near" and "closed" need ${NEAR.length} times, one for each loop`);

// Two times make a loop: Venus is nearest, and its way has crossed itself. The number and the bell
// come at the second, so they cannot be early or late. The first loop is slow and gets a rest.
const last = NEAR.length - 1;
const [rest, on] = cues.rest;
const KEYS = [
  [0, ...loops.day],
  ...NEAR.flatMap((day, i) => [
    [cues.near[i], day, i === 0 ? 26 : i === last ? 100 : 160],
    [cues.closed[i], day + CLOSES, i === 0 || i === last ? 8 : 220],
    ...(i ? [] : [[on, day + CLOSES + 2, 8]]),
  ]),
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
  const back = 1 - travel(t, rest, on + 0.5);
  const near = travel(t, 0.5, cues.near[0] - 0.4) * back;
  const speed = (dayAt(t + 0.01) - dayAt(t - 0.01)) / 0.02;
  const done = cues.closed.filter((at) => at <= t).length;
  return {
    day,
    stand: 1,
    // Its beginning follows Venus while the camera is close: the old way must not cross the words.
    path: [mix(LAP + 0.07 * MEET, NEAR[0] - CLOSES - 28, travel(t, 0.3, 1.5) * back), day],
    // Close, the way through this one loop is bright, and the way before it dim.
    since: NEAR[0] - CLOSES,
    old: 1 - 0.7 * travel(t, 0.2, 1.2) * (1 - travel(t, on + 0.1, on + 0.6)),
    zoom: loops.zoom[0] + close * near,
    // Where Venus turns, a line stays: against it one sees that Venus goes back.
    still: [TURN, travel(day, TURN - 6, TURN + 3) * (1 - travel(t, rest - 0.4, on))],
    x: aim[0] * near,
    y: aim[1] * near,
    sunlight: 0,
    // The line fades while it whirls.
    live: mix(1, 0.45, clamp((speed - 200) / 250)),
    lines: 0.4 * (1 - near),
    // A loop gets thick, and has its number and its bell, when it closes and not before.
    loops: cues.closed.map((at) => arrive(t, at, at + 0.3)),
    // Who sees Venus turn back? We do, from here.
    names: [
      travel(t, cues.near[0] - 0.9, cues.near[0] - 0.5) * (1 - travel(t, rest - 0.2, rest + 0.1)),
      0,
      0,
    ],
    ground: 1,
    trace: 1 - 0.35 * travel(t, on, on + 0.6),
    count: done ? `${done} ${done > 1 ? "loops" : "loop"}` : " ",
  };
});
