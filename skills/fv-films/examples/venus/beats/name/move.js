// One clock, two views. The loops step aside, and their own lines leave them as one flower, which
// opens into the rose on its way: the turn, backwards. Then the same line goes on in both.
const { arrive, mix, travel } = fvMotion;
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
  // The lines behind the live one shine in both: so one sees that it makes both.
  const fresh = 0.9 * travel(t, cues.there, cues.there + 0.6);
  return { day, zoom, live: 1, sweep: day - 2 * LAP, fresh };
};

/** Where the loops are, on their way to the side: x, y, size. */
const loopsAt = (t) => {
  const u = travel(t, cues.go, cues.aside);
  return [...middle, size].map((v, i) => mix(v, aside[i], u));
};

// From the Sun: `stand` goes back from 1 to 0 while the flower goes over.
sky.play((t) => {
  const u = travel(t, cues.over, cues.there);
  const [x, y, big] = loopsAt(t).map((v, i) => mix(v, rose[i], u));
  const { day, ...same } = both(t);
  return {
    ...same,
    day,
    stand: 1 - u,
    middle: [x, y],
    size: big,
    sunlight: travel(t, cues.there - 0.7, cues.there),
    lines: travel(t, cues.over, cues.over + 0.8), // until then they lie on the loops' own
    trace: travel(t, cues.there - 0.8, cues.there),
    path: [day - VENUS.year, day],
  };
});

// From Earth: the loops stay as they are.
sky.play((t) => {
  const [x, y, big] = loopsAt(t);
  return {
    ...both(t),
    stand: 1,
    middle: [x, y],
    size: big,
    // sound.mjs hears the flower go over.
    moved: travel(t, cues.over, cues.there),
    sunlight: 0,
    path: [LAP + 0.07 * MEET, name.day[0]],
    lines: 0.4,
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
    opacity: t < at ? 0 : 0.6 * (1 - arrive(t, at + 0.6, at + 1)),
  });
}
