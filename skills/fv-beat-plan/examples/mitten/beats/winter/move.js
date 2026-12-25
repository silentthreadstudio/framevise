// Winter: snow falls on a lost mitten until something inside it shivers.
const { ring, travel } = fvMotion;
const { play, make, put, mitten, outside, lean, snowed, words, T } = world();

const bump = make("circle", { class: "bump", cy: -300, r: 40 }, mitten);

play((t) => {
  outside(t, T.cues.shiver); // this scene starts the film, so its time is the film's
  snowed(travel(t, 0, T.cues.shiver));
  // It leans under the snow. Then something pushes from inside: that is why we come closer.
  const shiver = ring(t - T.cues.shiver, 6, 3);
  lean(4 * travel(t, 0, T.cues.shiver) + 9 * shiver);
  put(bump, { cx: -55 - 85 * Math.abs(shiver) });
  words(t);
});
