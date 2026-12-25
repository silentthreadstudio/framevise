// Earth takes the Sun's place. No picture is exchanged: the same 730 lines slide to where Earth
// stands, and not one of them turns.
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
    zoom: sky.between(t, 0, dur, turn.zoom, loops.zoom),
    live: 1,
    // Venus is one dot on every line: they hold the new shape from the first moment on.
    beads: travel(t, cues.go, cues.go + 0.9),
    call: t > cues.call ? arrive(t, cues.call, cues.call + 0.7) : 0,
    fresh: 0,
    lines: 1 - 0.2 * stand,
  };
});
