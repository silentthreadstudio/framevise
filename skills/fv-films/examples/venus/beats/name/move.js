// One clock, two views. The loops step aside, and their own lines fly over and are the rose. Then
// Earth, Venus and the line between them go on in both: the same line, seen from two places.
const { mix, travel, arrive } = fvMotion;
const { cues, dur } = sky.times();
const { name } = sky.JOINS;
const { LAP, MEET, NEAR, VENUS } = sky;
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
const both = (t) => {
  const day = sky.between(t, 0, dur, name.day, [name.day[0] + 62 * dur, 70]);
  // The light in the lines is the trail of the live one.
  return { day, zoom, sweep: day - 2 * LAP, fresh: travel(t, cues.there, cues.there + 0.6) };
};

/** Where the loops are, on their way to the side. */
function loopsAt(t) {
  const u = travel(t, cues.go, cues.aside);
  const at = [mix(middle[0], aside[0], u), mix(middle[1], aside[1], u)];
  return { stand: 1, zoom, middle: at, size: mix(size, aside[2], u) };
}

// From the Sun: the lines leave the loops, all but together, and open into the rose on the way.
const LONG = 1.5; // seconds that one line flies
sky.play((t) => {
  const done = travel(t, cues.build + LONG, cues.there);
  const { day, ...same } = both(t);
  return {
    ...same,
    day,
    middle: rose.slice(0, 2),
    size: rose[2],
    from: loopsAt(t),
    flown: (i) => {
      const start = mix(cues.build, cues.there - LONG, i);
      return travel(t, start, start + LONG);
    },
    planets: done,
    live: done,
    trace: done,
    sunlight: done,
    path: [day - VENUS.year, day],
  };
});

// From Earth: the loops stay as they are.
sky.play((t) => {
  const u = travel(t, cues.go, cues.aside);
  return {
    ...both(t),
    ...loopsAt(t),
    live: 1,
    // sound.mjs hears the lines fly.
    moved: travel(t, cues.build, cues.there),
    sunlight: 0,
    path: [LAP + 0.07 * MEET, name.day[0]],
    beads: 1 - 0.5 * u,
    lines: 0.8,
    passes: NEAR.map(() => 0.6),
    trace: 1 - 0.3 * u,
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
