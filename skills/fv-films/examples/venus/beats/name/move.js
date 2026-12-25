// Back to the Sun: the five near places fall onto one circle, and each becomes a letter.
const { clamp, mix, travel, arrive } = fvMotion;
const { cues, dur } = sky.times();
const { name } = sky.JOINS;
const { LAP, NEAR, UPRIGHT, VENUS } = sky;
const last = cues.letter.at(-1);

const { make, put, stroke } = fvPage();
const WORD = "VENUS";
const threads = [...WORD].map(() => stroke(2, "thread"));
const star = stroke(3, "star");
const { word, middle: centre } = sky.layout();
const [start, foot, tall] = word;
// Where the word stands above the figure, a letter goes to its side first and then rises: so none
// flies over one that has landed. Beside the figure it takes one curve.
const above = foot < centre[1];
let left = start;
const letters = [...WORD].map((letter) => {
  const { d, middle, wide } = fvLetters.at(letter, left, foot, tall);
  left += wide;
  return { node: make("path", { class: "letter" }), become: fvLetters.from(13, d), middle };
});

sky.play((t) => {
  const stand = 1 - travel(t, cues.go, cues.there);
  const day = sky.between(t, 0, dur, name.day, [name.day[0] + 26 * dur, 26]);
  return {
    day,
    stand,
    // The sky turns until the star stands upright.
    tilt: UPRIGHT * (1 - stand),
    path: [mix(day - VENUS.year, LAP - 150, travel(stand, 0, 0.35)), day],
    zoom: name.zoom[0],
    // The film ends as it began: with one line from Earth to Venus.
    live: Math.max(stand, travel(t, last + 0.9, last + 1.5)),
    beads: travel(stand, 0, 0.5),
    lines: 1 - 0.2 * stand - 0.35 * travel(t, cues.letter[0], last),
    passes: NEAR.map(() => 1),
    also: (seen) => {
      const places = NEAR.map((day) => seen(VENUS, day));
      drawStar(t, places);
      for (const [i, letter] of letters.entries()) fly(t, letter, i, places[i]);
    },
  };
});

/** One stroke through the near places, in their order. Where it leaves a place, a letter leaves. */
function drawStar(t, places) {
  const side = cues.letter[1] - cues.letter[0];
  const u = clamp((t - cues.letter[0]) / side, 0, places.length - 0.001);
  const i = Math.floor(u);
  const [a, b] = [places[i], places[(i + 1) % places.length]];
  const done = [...places.slice(0, i + 1), [mix(a[0], b[0], u - i), mix(a[1], b[1], u - i)]];
  put(star, { d: `M${done.map((p) => p.join(" ")).join("L")}`, opacity: u > 0 ? 1 : 0 });
}

/** A near place leaves its circle and becomes a letter on the way. */
function fly(t, { node, become, middle }, i, from) {
  const at = cues.letter[i];
  const u = travel(t, at, at + (above ? 0.7 : 1));
  const v = above ? travel(t, at + 0.4, at + 1) : u;
  const cx = mix(from[0], middle[0], u);
  const cy = mix(from[1], middle[1], v) - (above ? 0 : 120 * Math.sin(Math.PI * u));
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
