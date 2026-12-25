// Earth takes the Sun's place. No picture is exchanged: the same 730 lines are measured from Earth.
const { arrive, travel } = fvMotion;
const { cues, dur } = sky.times();
const { turn, loops } = sky.JOINS;

sky.play((t) => {
  const stand = travel(t, cues.go, cues.there);
  const day = sky.between(t, 0, dur, turn.day, loops.day);
  return {
    day,
    stand,
    path: [sky.LAP - 150, day],
    zoom: turn.zoom[0],
    live: 1,
    // Venus is one dot on every line: they hold the new shape from the first moment on.
    beads: travel(t, cues.go, cues.go + 0.9),
    call: t > cues.call ? arrive(t, cues.call, cues.call + 0.7) : 0,
    names: [arrive(t, 0.1, 0.5) * (1 - travel(t, cues.go, cues.go + 0.5)), 0, 0],
    fresh: 0,
    lines: 1 - 0.2 * stand,
  };
});
