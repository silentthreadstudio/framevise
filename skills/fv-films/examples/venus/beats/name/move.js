// One sky, two views. The figure divides: one stays with Earth, one goes back to the Sun. Then the
// same lines shine in both at the same time, and the five loops become the word.
const { mix, travel, arrive } = fvMotion;
const { cues, dur } = sky.times();
const { name } = sky.JOINS;
const { LAP, LIGHT, NEAR, VENUS } = sky;

const { word, pair, small, middle, size } = sky.layout();
const apartAt = (t) => travel(t, cues.go, cues.there);

/** What both views have in common: the day, and the light that runs through the lines. */
function both(t, i) {
  const apart = apartAt(t);
  const day = sky.between(t, 0, dur, name.day, [name.day[0] + 20 * dur, 20]);
  return {
    day,
    middle: [mix(middle[0], pair[i][0], apart), mix(middle[1], pair[i][1], apart)],
    size: mix(size, small, apart),
    zoom: name.zoom[0],
    sweep: LIGHT * (t - cues.go),
    fresh: travel(t, cues.go, cues.there),
  };
}

const { make, put, stroke } = fvPage();
const WORD = "VENUS";
const threads = [...WORD].map(() => stroke(2, "thread"));
let [left, foot, tall] = word;
const letters = [...WORD].map((letter) => {
  const { d, middle, wide } = fvLetters.at(letter, left, foot, tall);
  left += wide;
  return { node: make("path", { class: "letter" }), become: fvLetters.from(13, d), middle };
});

// From Earth: the loops stay as they are.
sky.play((t) => ({
  ...both(t, 0),
  stand: 1,
  sunlight: name.sunlight * (1 - apartAt(t)),
  planets: 1 - travel(t, cues.go, cues.go + 0.5),
  live: 1 - travel(t, cues.go, cues.go + 0.5),
  path: [LAP - 150, name.day[0]],
  beads: 1,
  lines: 0.8,
  passes: NEAR.map(() => 1),
  // Its outline steps back, so that the light in the lines is seen here too.
  trace: 1 - 0.5 * apartAt(t),
  also: (seen) => {
    for (const [i, letter] of letters.entries()) fly(t, letter, i, seen(VENUS, NEAR[i]));
  },
}));

// From the Sun: the same lines slide back, and are the rose.
sky.play((t) => {
  const stand = 1 - apartAt(t);
  // At first it lies exactly on the other one: it must not make that one brighter.
  const come = travel(t, cues.go, cues.go + 0.6);
  const { day } = both(t, 1);
  return {
    ...both(t, 1),
    stand,
    planets: 0,
    trace: come,
    sunlight: come * mix(1, name.sunlight, stand),
    path: [mix(day - VENUS.year, LAP - 150, travel(stand, 0, 0.35)), day],
    beads: come * travel(stand, 0, 0.5),
    lines: come * (1 - 0.2 * stand),
  };
});

/** A letter leaves its loop, and goes to its side sooner than it rises: so none flies over another. */
function fly(t, { node, become, middle }, i, from) {
  const at = cues.letter[i];
  const cx = mix(from[0], middle[0], travel(t, at, at + 0.7));
  const cy = mix(from[1], middle[1], travel(t, at + 0.15, at + 1));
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
