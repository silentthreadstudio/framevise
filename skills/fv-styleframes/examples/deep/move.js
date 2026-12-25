// Two men hang in a steel ball, 640 metres down. Their lamp finds a fish with a row of lights.
// Told from a real dive of 1932. The fish has not been seen since.
// This is the animatic: plain shapes, each with the name of its part. The looks paint these.
const { mix, clamp, span, travel, arrive, spring, chance } = fvMotion;
const { make, put, stroke, play } = fvPage();

// 1 SHAPE: two frames, two compositions. `ball` hangs, `nose` is the tip of the fish.
const W = Number(document.getElementById("root").dataset.width);
const { ball, nose, long, lamp, open, water, say } = {
  "16x9": {
    ball: { x: 520, y: 372, r: 196 },
    nose: { x: 905, y: 664 },
    long: 960,
    lamp: 31,
    open: 0.3,
    water: [0.3, 0.52, 0.76],
    say: { x: 144, y: 968, lines: ["Seen once, in 1932."] },
  },
  "9x16": {
    ball: { x: 670, y: 500, r: 226 },
    nose: { x: 120, y: 1120 },
    long: 890,
    lamp: 131,
    open: 0.18,
    water: [0.3, 0.52, 0.87], // its edge must not run through the words
    say: { x: 170, y: 1410, lines: ["Seen once,", "in 1932."] },
  },
}[document.getElementById("root").dataset.format];
const H = Number(document.getElementById("root").dataset.height);

const layers = water.map((at, i) => ({
  at,
  node: make("path", { class: `deep-${i + 1}` }),
}));
const flakes = Array.from({ length: 110 }, () => make("circle", { class: "snow" }));
const beam = make("path", { class: "beam" });

const fish = make("g");
const barbel = stroke(7, "barbel", fish);
const lure = make("circle", { r: 15, class: "lure" }, fish);
const finBack = make("path", { class: "fin" }, fish);
const finLow = make("path", { class: "fin" }, fish);
const tail = make("path", { class: "fin" }, fish);
const jaw = make("path", { class: "jaw" }, fish);
const teethLow = make("path", { class: "teeth" }, fish);
const body = make("path", { class: "fish" }, fish);
const teeth = make("path", { class: "teeth" }, fish);
const gill = stroke(6, "gill", fish);
const eye = make("circle", { r: 34, class: "eye" }, fish);
const pupil = make("circle", { r: 16, class: "pupil" }, fish);
const spots = Array.from({ length: 17 }, () => make("circle", { class: "spot" }, fish));

const cable = stroke(12, "cable");
const sphere = make("g");
make("path", { d: "M-96 150H96L122 212H-122Z", class: "skid" }, sphere);
const port = make("g", {}, sphere);
make("rect", { x: 150, y: -46, width: 66, height: 92, rx: 10, class: "port" }, port);
const glass = make("rect", { x: 208, y: -34, width: 16, height: 68, rx: 7, class: "glass" }, port);
make("rect", { x: -34, y: -222, width: 68, height: 60, rx: 10, class: "port" }, sphere);
make("circle", { r: 186, class: "ball" }, sphere);
make("circle", { cx: -36, cy: 6, r: 92, class: "hatch" }, sphere);
for (let i = 0; i < 10; i++) {
  const a = (i / 10) * 6.2832;
  make(
    "circle",
    { cx: -36 + 72 * Math.cos(a), cy: 6 + 72 * Math.sin(a), r: 9, class: "bolt" },
    sphere,
  );
}

// The words come out from under the slot's lower edge, all lines of it.
const HIGH = 130 * say.lines.length;
const slot = make("clipPath", { id: "slot" });
make("rect", { x: 0, y: say.y - 104, width: W, height: HIGH, class: "cut" }, slot);
const words = make("g", { "clip-path": "url(#slot)" });
const said = say.lines.map((line) => {
  const node = make("text", { x: say.x, class: "words" }, words);
  node.textContent = line;
  return node;
});

// 2 PATH
/** The fish lies along a line that bends: `u` runs from its nose, 0, to its tail, 1. */
const spine = (u, t) => {
  const x = long * u;
  const wave = 0.045 * long * u * Math.sin(5.2 * u - 2.6 * t);
  return { x, y: wave - 0.24 * long * u * u };
};
const THICK = [
  [0, 0.008],
  [0.025, 0.036],
  [0.07, 0.062],
  [0.13, 0.076],
  [0.24, 0.074],
  [0.45, 0.058],
  [0.68, 0.038],
  [0.86, 0.02],
  [0.95, 0.012],
  [1, 0.012],
];
const thick = (u) => {
  const i = Math.max(
    1,
    THICK.findIndex(([at]) => at >= u),
  );
  const [a, b] = [THICK[i - 1], THICK[i]];
  const v = (u - a[0]) / (b[0] - a[0]);
  return long * mix(a[1], b[1], v * v * (3 - 2 * v));
};
const line = (points) => points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L");
/** A place beside the spine: `side` -1 is its back, 1 its belly, 0 the middle. */
const on = (u, side, t) => {
  const p = spine(u, t);
  return [p.x, p.y + side * thick(u)];
};

play((t) => {
  // The ball comes down fast, slows, and hangs. Its cable is always straight above it.
  const down = arrive(t, -0.5, 1.7);
  const sway = 7 * Math.sin(1.5 * t + 0.4) * (1 - 0.4 * down);
  const at = { x: ball.x + sway, y: mix(-420, ball.y, down) + 5 * Math.sin(1.1 * t) };
  const k = ball.r / 186;
  put(sphere, { transform: `translate(${at.x} ${at.y}) rotate(${-0.25 * sway}) scale(${k})` });
  put(cable, { d: `M${ball.x} -20L${at.x} ${at.y - 215 * k}` });
  put(port, { transform: `rotate(${lamp})` });

  // The water goes up as the ball goes down: near layers more than far ones.
  layers.forEach(({ at: high, node }, i) => {
    const y = H * high + (1 - down) * (260 + 200 * i);
    const s = 18 * Math.sin(0.8 * t + 2 * i);
    const c = W / 4;
    put(node, {
      d: `M-40 ${y + 30}C${c * 0.6} ${y - 70 - s} ${c * 1.2} ${y + 60 + s} ${c * 2} ${y + 10}S${c * 3.2} ${y - 80 + s} ${W + 40} ${y + 20 - s}V${H + 40}H-40Z`,
    });
  });
  flakes.forEach((n, i) => {
    const near = 0.4 + chance(i, 2);
    const y = (chance(i, 1) * 1.1 * H - 26 * near * t + (1 - down) * 700 * near + 2200) % (1.1 * H);
    const cx = chance(i) * W + 9 * Math.sin(t + i),
      cy = y - 0.05 * H;
    // No flake behind the words: it would look like dirt on a letter.
    const off = Math.max(
      say.x - 60 - cx,
      cx - say.x - 860,
      say.y - 130 - cy,
      cy - say.y - HIGH + 80,
    );
    put(n, { cx, cy, r: (1.6 + 3.4 * near * near) * span(off, 0, 40) });
  });

  // The lamp opens, once the ball hangs still.
  const lit = clamp(spring(t - 1.75, 1.7, 0.62), 0, 1.2);
  const a = (lamp * Math.PI) / 180;
  const from = { x: at.x + 222 * k * Math.cos(a), y: at.y + 222 * k * Math.sin(a) };
  const far = 1700,
    wide = open * lit;
  const ray = (side, d) => [from.x + d * Math.cos(a + side), from.y + d * Math.sin(a + side)];
  const lip = (s) => [from.x - s * 32 * k * Math.sin(a), from.y + s * 32 * k * Math.cos(a)];
  put(beam, {
    d: `M${line([lip(-1), ray(-wide, far), ray(wide, far), lip(1)])}Z`,
    opacity: lit > 0 ? 1 : 0,
  });
  put(glass, { opacity: lit > 0 ? 1 : 0.35 });

  // The fish glides into the light and stops. Its lights came first.
  const come = travel(t, 0.7, 3);
  put(fish, {
    transform: `translate(${nose.x + (1 - come) * 900 + 6 * Math.sin(1.3 * t)} ${nose.y + (1 - come) * 120})`,
  });
  const us = Array.from({ length: 61 }, (_, i) => i / 60);
  const back = us.map((u) => on(u, -1, t)),
    belly = us
      .filter((u) => u > 0.15)
      .map((u) => on(u, 1, t))
      .reverse();
  const hinge = on(0.15, 0.5, t);
  put(body, {
    d: `M${line([...back, ...belly, hinge, on(0.09, 0.42, t), on(0.03, 0.5, t), on(0, 0.3, t)])}Z`,
  });
  // The jaw hangs open, and shuts a little when the light comes.
  const gape = 0.082 - 0.024 * travel(t, 2.3, 3.2) + 0.004 * Math.sin(2 * t);
  const chin = [long * 0.004, long * gape + 20];
  put(jaw, {
    d: `M${line([hinge])}C${long * 0.09} ${hinge[1] + 16} ${long * 0.04} ${chin[1] - 8} ${chin[0]} ${chin[1] - 16}C${chin[0] - 14} ${chin[1] + 14} ${long * 0.08} ${chin[1] + 34} ${long * 0.17} ${on(0.17, 0.97, t)[1]}Z`,
  });
  const fang = (x, y, h, w = 9) => `M${x - w} ${y}L${x - 2} ${y + h}L${x + w} ${y}Z`;
  put(teeth, {
    d: [0.014, 0.05, 0.086, 0.112]
      .map((u, i) => fang(long * u, on(u, 0.38, t)[1], [54, 36, 28, 16][i], 10))
      .join(""),
  });
  put(teethLow, {
    d: [0.032, 0.068, 0.1]
      .map((u, i) =>
        fang(long * u, mix(chin[1] - 10, hinge[1] + 14, u / 0.135), [-46, -32, -20][i], 10),
      )
      .join(""),
  });
  const g = on(0.19, -0.6, t),
    g2 = on(0.19, 0.7, t);
  put(gill, { d: `M${g[0]} ${g[1]}Q${g[0] + 36} ${(g[1] + g2[1]) / 2} ${g2[0]} ${g2[1]}` });
  const e = on(0.08, -0.3, t);
  put(eye, { cx: e[0], cy: e[1] });
  put(pupil, { cx: e[0] - 8, cy: e[1] - 2 });
  const fin = (u, side, high, wide) => {
    const [x, y] = on(u, 0.8 * side, t),
      [x2, y2] = on(u + wide, 0.8 * side, t);
    const lean = 14 * Math.sin(2.6 * t - 4);
    return `M${x} ${y}Q${mix(x, x2, 0.35)} ${y + side * high * 0.9} ${mix(x, x2, 0.8) + 30} ${y + side * high + lean}Q${mix(x, x2, 0.86)} ${y + side * high * 0.4} ${x2} ${y2}Z`;
  };
  put(finBack, { d: fin(0.66, -1, 0.09 * long, 0.18) });
  put(finLow, { d: fin(0.68, 1, 0.08 * long, 0.18) });
  const [tx, ty] = on(0.98, 0, t),
    flick = 26 * Math.sin(2.6 * t - 5);
  put(tail, {
    d: `M${tx - 20} ${ty}Q${tx + 50} ${ty - 40} ${tx + 130} ${ty - 112 + flick}Q${tx + 74} ${ty} ${tx + 118} ${ty + 104 + flick}Q${tx + 40} ${ty + 34} ${tx - 20} ${ty}Z`,
  });
  const swing = 30 * Math.sin(1.7 * t);
  const tip = [long * 0.03 + swing, chin[1] + 0.105 * long];
  put(barbel, {
    d: `M${long * 0.05} ${chin[1] + 8}C${long * 0.05 - 24} ${chin[1] + 60} ${tip[0] + 50} ${tip[1] - 60} ${tip[0]} ${tip[1]}`,
  });
  put(lure, { cx: tip[0], cy: tip[1] });
  spots.forEach((n, i) => {
    const [x, y] = on(0.23 + 0.044 * i, 0.3, t);
    put(n, { cx: x, cy: y, r: 12 - 0.42 * i });
  });

  said.forEach((n, i) => {
    put(n, { y: say.y + 120 * i + (HIGH + 10) * (1 - arrive(t, 2.9 + 0.12 * i, 3.4 + 0.12 * i)) });
  });
});
