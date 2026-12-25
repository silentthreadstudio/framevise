// We go and stand on Earth. No time passes: Earth goes to the middle, and takes the ends of all its
// lines along. Not one line turns. So the rose opens into loops, and is a flower in every picture.
const { arrive, mix, travel } = fvMotion;
const { cues, dur } = sky.times();
const { turn, loops } = sky.JOINS;
const { LAP, MEET, VENUS } = sky;

sky.play((t) => {
  const day = t < cues.year ? turn.day[0] : sky.between(t, cues.year, dur, turn.day, loops.day);
  const u = travel(t, cues.go, cues.there);
  const after = 1 - travel(t, cues.there + 0.1, dur);
  const left = 1 - travel(t, dur - 0.5, dur - 0.05); // the Sun: from here only Venus is to be followed
  return {
    day,
    stand: u,
    // The old way goes while it is not seen: so later each loop is drawn and counted in one second.
    path: [t < cues.there ? LAP - VENUS.year : LAP + 0.07 * MEET, day],
    // The Sun leaves the middle: it says its name again.
    names: [0, 0, travel(t, cues.go + 0.3, cues.go + 0.7) * left],
    sunlight: left,
    ground: 1,
    zoom: sky.between(t, 0, dur, turn.zoom, loops.zoom),
    live: 1,
    // The dots are where the lines end. They go again: the loops must not be there before Venus.
    beads: 0.8 * travel(t, cues.go + 0.5, cues.there) * after,
    call: t > cues.call ? arrive(t, cues.call, cues.call + 0.7) : 0,
    fresh: 0,
    // The smaller the flower, the closer its lines: it is dimmed by as much, or it burns out.
    lines: (1 - 0.2 * u - 0.55 * Math.sin(Math.PI * u) ** 2) * mix(0.5, 1, after),
    trace: 1 - travel(t, cues.go, cues.go + 0.4) + travel(t, cues.there, cues.there + 0.4),
  };
});
