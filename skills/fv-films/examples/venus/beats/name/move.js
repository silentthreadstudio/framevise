// One clock, two views. The loops step aside, and their line from Earth to Venus goes over to the
// other side. There it turns once, and leaves the rose behind it. Then both lines turn on together.
const { arrive, mix, span, travel } = fvMotion;
const { cues } = sky.times();
const { name } = sky.JOINS;
const { EARTH, EVERY, LAP, MEET, NEAR, VENUS } = sky;
const { word, aside, rose, middle, size } = sky.layout();

const { make, put, stroke } = fvPage();
const WORD = "VENUS";
const threads = [...WORD].map(() => stroke(2, "thread"));
let [left, foot, tall] = word;
const letters = [...WORD].map((letter) => {
  const { d, middle, wide } = fvLetters.at(letter, left, foot, tall);
  left += wide;
  return { node: make("path", { class: "letter" }), become: fvLetters.from(8, d), middle };
});

const zoom = name.zoom[0];
/** The same day in both: a slow start, one year while the rose is drawn, then slowly on. */
const begin = [name.day[0] + 20, 60];
const drawn = [begin[0] + EARTH.year, 90];
function dayAt(t) {
  if (t < cues.draw) return sky.between(t, 0, cues.draw, name.day, begin);
  if (t < cues.there) return sky.between(t, cues.draw, cues.there, begin, drawn);
  return drawn[0] + drawn[1] * (t - cues.there);
}
const both = (t) => ({
  day: dayAt(t),
  zoom,
  live: 1,
  // The light in the lines is the trail of the live one.
  sweep: dayAt(t) - 2 * LAP,
  fresh: travel(t, cues.there, cues.there + 0.6),
});

/** Where the loops are, on their way to the side. */
function loopsAt(t) {
  const u = travel(t, cues.go, cues.aside);
  return [mix(middle[0], aside[0], u), mix(middle[1], aside[1], u), mix(size, aside[2], u)];
}

// From the Sun. The line comes out of the loops as it is, so at first its Earth lies on theirs.
sky.play((t) => {
  const u = travel(t, cues.over, cues.draw);
  const [x, y, big] = loopsAt(t);
  const day = dayAt(t);
  const long = mix(big * sky.room(1), rose[2], u);
  const [ex, ey] = sky.place(EARTH, day);
  const from = [x - long * Math.exp(zoom) * ex, y + long * Math.exp(zoom) * ey];
  const done = travel(t, cues.there - 0.4, cues.there);
  // One turn of the line uncovers all eight years: each line comes when Earth is where it began.
  const round = (dayAt(t) - begin[0]) / EARTH.year;
  return {
    ...both(t),
    middle: [mix(from[0], rose[0], u), mix(from[1], rose[1], u)],
    size: long,
    planets: t < cues.over ? 0 : 1,
    live: t < cues.over ? 0 : 1,
    grown: (i) => {
      const years = (i * EVERY - begin[0]) / EARTH.year;
      return span(round, years - Math.floor(years), years - Math.floor(years) + 0.04);
    },
    trace: done,
    sunlight: u,
    path: [day - VENUS.year, day],
  };
});

// From Earth: the loops stay as they are.
sky.play((t) => {
  const [x, y, big] = loopsAt(t);
  const u = travel(t, cues.go, cues.aside);
  return {
    ...both(t),
    stand: 1,
    middle: [x, y],
    size: big,
    // sound.mjs hears the line go over.
    moved: travel(t, cues.over, cues.draw),
    sunlight: 0,
    path: [LAP + 0.07 * MEET, name.day[0]],
    beads: 1 - 0.5 * u,
    lines: 0.8,
    loops: NEAR.map(() => 1),
    trace: 0.65,
    also: (seen) => {
      for (const [i, letter] of letters.entries()) fly(t, letter, i, seen(VENUS, NEAR[i]));
    },
  };
});

/** A letter leaves its loop and flies straight to its place: so it passes beside the label. */
function fly(t, { node, become, middle }, i, from) {
  const at = cues.letter[i];
  const cx = mix(from[0], middle[0], travel(t, at, at + 0.9));
  const cy = mix(from[1], middle[1], travel(t, at, at + 0.9));
  put(node, {
    d: become(travel(t, at + 0.2, at + 1)),
    transform: `translate(${cx.toFixed(2)} ${cy.toFixed(2)})`,
    opacity: t >= at ? 1 : 0,
  });
  put(threads[i], {
    d: `M${from.join(" ")}L${cx} ${cy}`,
    opacity: t < at ? 0 : 0.6 * (1 - arrive(t, at + 0.75, at + 1.4)),
  });
}
