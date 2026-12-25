// Tenant: the wool gives way, and somebody looks out.
const { clamp, ring, spring } = fvMotion;
const { make, put, play, mitten, outside, lean, snowed, words, T } = world();
const WINTER = { dur: 4, shiver: 2.4 }; // the scene before this one: camera and snow go on from there

const hole = make("circle", { class: "hole", cx: -4, cy: -300 }, mitten);
const inside = make("clipPath", { id: "inside" });
const edge = make("circle", { cx: -4, cy: -300 }, inside);
const room = make("g", { "clip-path": "url(#inside)" }, mitten);
const bird = make("g", {}, room);
make("circle", { class: "bird", r: 62 }, bird);
make("circle", { class: "eye", cx: 20, cy: -16, r: 11 }, bird);
make("path", { class: "beak", d: "M56 -13L108 5L54 24Z" }, bird);

play((t) => {
  outside(t + WINTER.dur, WINTER.shiver);
  snowed(1);
  lean(4 + 6 * ring(t - T.cues.push, 6, 4));
  const open = clamp(spring(t - T.cues.push, 2, 0.6), 0, 1.2);
  put(hole, { r: 86 * open });
  put(edge, { r: 86 * open });
  const up = spring(t - T.cues.look, 1.6, 0.55);
  put(bird, { transform: `translate(-30 ${-296 + 190 * (1 - up)})` });
  words(t);
});
