// We go and stand on Earth. Earth moves first, to the middle, and pulls the ends of its lines after
// it, the near ones before the far ones. Not one line turns: their other ends open into loops.
const { arrive, mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { turn, loops } = sky.JOINS;

const LONG = 1.15; // seconds that one line takes
sky.play((t) => {
  const day = t < cues.year ? turn.day[0] : sky.between(t, cues.year, dur, turn.day, loops.day);
  return {
    day,
    stand: travel(t, cues.go, cues.there),
    pull: (far) => {
      const from = mix(cues.go, cues.there - LONG, far);
      return travel(t, from, from + LONG);
    },
    path: [sky.LAP - 150, day],
    zoom: sky.between(t, 0, dur, turn.zoom, loops.zoom),
    live: 1,
    beads: travel(t, cues.go + 0.5, cues.there),
    call: t > cues.call ? arrive(t, cues.call, cues.call + 0.7) : 0,
    fresh: 0,
    lines: 1 - 0.2 * travel(t, cues.go, dur),
  };
});
