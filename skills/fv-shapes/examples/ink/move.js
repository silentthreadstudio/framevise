// A hand writes "ink" under the dot, which was the dot of the i all along.
// LOOK: warm paper, brown-black ink, a drop of sealing-wax red.
const INK = "#231a14",
  HOT = "#c4311c";
const { travel, glide, ring } = fvMotion;
const { make, put, dot, dotAt, play, DUR } = fvPage({ ink: INK, hot: HOT });

const go = (list) => list.map(([x, y]) => [x + 20, y + 40]);
// 1 SHAPE: the word, one point for each bend of the hand. 3 TIMES: from, to.
const letters = fvInk.write(
  go([
    [190, 1040],
    [262, 960],
    [330, 862],
    [322, 950],
    [312, 1040],
    [338, 1084],
    [388, 1050],
    [436, 960],
    [468, 872],
    [462, 960],
    [448, 1080],
    [466, 985],
    [520, 900],
    [574, 880],
    [596, 940],
    [580, 1040],
    [604, 1086],
    [656, 1040],
    [716, 930],
    [782, 780],
    [798, 690],
    [782, 648],
    [750, 652],
    [728, 700],
    [718, 800],
    [706, 940],
    [690, 1080],
    [712, 990],
    [770, 902],
    [826, 884],
    [836, 936],
    [790, 980],
    [734, 990],
    [786, 1018],
    [826, 1074],
    [880, 1080],
    [950, 1010],
  ]),
  { from: 0.25, to: 2.3, thin: 9, thick: 46 },
);
// 2 PATH: the second stroke, once the word stands.
const swash = fvInk.write(
  go([
    [930, 1200],
    [760, 1176],
    [520, 1180],
    [300, 1212],
    [236, 1240],
    [300, 1252],
    [520, 1232],
    [700, 1226],
  ]),
  { from: 2.45, to: 2.95, thin: 7, thick: 30, taper: 160 },
);
const word1 = make("path", { fill: INK });
const under = make("path", { fill: INK });
const ball = dot();
const OUT = 3.4;
const wipe = make("clipPath", { id: "wipe" });
const edge = make("rect", { x: 0, y: 0, width: 1080, height: 1920 }, wipe);
const pulled = make("g", { "clip-path": "url(#wipe)" });
pulled.append(word1, under);
ball.parentNode.append(ball); // on top of the word
play((t) => {
  put(word1, { d: letters.ink(t) });
  put(under, { d: swash.ink(t) });
  // Leaving: the ink runs out to the right, behind an edge that follows the dot.
  const gone = travel(t, OUT - 0.05, DUR - 0.12);
  put(edge, { x: 1080 * gone });
  const nod = 10 * ring(t - 0.62, 3, 7) + 16 * ring(t - 2.95, 3, 6);
  const x = glide(t, [OUT, 372, 0], [DUR, 720, 0]);
  const y = t < OUT ? 790 + nod : glide(t, [OUT, 790, 0], [DUR, 1120, 700]);
  dotAt(
    ball,
    x,
    y,
    26 + 10 * travel(t, 0, 0.4) - 10 * travel(t, OUT, DUR),
    0.12 * ring(t - 2.95, 3, 6),
  );
});
