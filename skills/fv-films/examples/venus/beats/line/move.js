// One line, seen close, so that everybody knows what a line is before there are many.
// The planets step four days, stop, and a line joins them. The steps get shorter until they run.
const { clamp, mix, span, arrive, travel, ring } = fvMotion;
const { cues, dur } = sky.times();
const { rose } = sky.JOINS;
const { EVERY, MID } = sky;
const { tail } = sky.layout();

/** The planets glide in, then take one step to each line and stand still for it. */
function dayAt(t) {
  if (t < cues.line[0]) return tail * (1 - arrive(t, -0.6, cues.line[0]));
  const next = cues.line.findIndex((at) => at > t);
  const i = next < 0 ? cues.line.length : next;
  const [from, to] = [cues.line[i - 1], cues.line[i] ?? dur];
  const step = Math.min(to - from, 0.34);
  // Short steps are even: they have become one movement.
  const u = clamp((t - (to - step)) / step);
  return EVERY * (i - 1 + mix(travel(u, 0, 1), u, clamp((0.45 - (to - from)) / 0.25)));
}

const first = (t) =>
  mix(span(t, cues.line[0], cues.touch), travel(t, cues.line[0], cues.touch), 0.5);

sky.play((t) => {
  const day = dayAt(t);
  const go = (key, from) => sky.between(t, cues.leave, dur, from, rose[key]);
  const name = arrive(t, 0, 0.4) * (1 - travel(t, cues.leave + 0.9, cues.leave + 1.3));
  return {
    day,
    // The first line is drawn as slowly as its sentence is read, and Venus feels it arrive.
    grown: (i) =>
      i ? arrive(t, cues.line[i] ?? dur + 1, (cues.line[i] ?? dur + 1) + 0.3) : first(t),
    hit: 0.9 * ring(t - cues.touch, 1.6, 5),
    path: [tail, day],
    // While the planets wait, the camera still comes nearer: no picture stands still.
    zoom: t < cues.leave ? 1.02 + 0.035 * (t - cues.leave) : go("zoom", [1.02, 0.035]),
    x: go("x", [0.03 - MID, 0]),
    // The camera goes down with the planets, so that the newest line is always in the middle.
    y: sky.between(t, cues.line[1], dur, [0.06, 0], rose.y),
    names: [name, name, arrive(t, cues.sun, cues.sun + 0.4)],
    blur: day - dayAt(t - 1 / 60),
  };
});
