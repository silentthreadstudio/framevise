// The ball is caught by a twig and swells into a pear. A pull, a click: the same outline is a bulb.
// 1 SHAPE: outlines that begin at the top of the neck and go clockwise.
// LOOK: deep green room, everything else in cream; when lit, it is the lamp.
const INK = "#f5ecd7",
  HOT = "#f6c037",
  WHITE = "#fff6d8",
  PAPER = "#1f4b43",
  LEAF = "#7fb38a";
const { mix, arrive, leave, travel, spring, ring } = fvMotion;
const { make, put, stroke, play, DUR } = fvPage({ ink: INK, hot: HOT });

const BALL = "M502 834A46 46 0 0 1 502 926A46 46 0 0 1 502 834Z";
const PEAR =
  "M540 720C592 720 612 776 622 850C634 936 742 972 742 1112C742 1232 650 1302 540 1302C430 1302 338 1232 338 1112C338 972 446 936 458 850C468 776 488 720 540 720Z";
const BULB =
  "M540 762L604 762C606 862 728 900 728 1078C728 1186 640 1266 540 1266C440 1266 352 1186 352 1078C352 900 474 862 476 762Z";
const LAST = "M540 926A34 34 0 0 1 540 994A34 34 0 0 1 540 926Z";
const swell = fvOutline.pair(BALL, PEAR),
  change = fvOutline.pair(PEAR, BULB),
  shrink = fvOutline.pair(BULB, LAST);
// 3 TIMES: grows, is pulled, clicks, goes.
const GROW = 0.05,
  PULL = 1.55,
  CLICK = 1.95,
  OUT = 3.25;
const back = make("g");
const rays = Array.from({ length: 9 }, () => stroke(13));
const hung = make("g");
const twig = stroke(22, INK, back);
const stem = stroke(15, INK, hung);
const leaf = make("path", { d: "M0 0C36 -74 130 -86 176 -40C120 10 50 24 0 0Z", fill: LEAF }, back);
const body = make("path", { fill: HOT }, hung);
const shine = stroke(17, WHITE, hung);
const cap = make(
  "path",
  { fill: INK, stroke: INK, "stroke-width": 10, "stroke-linejoin": "round" },
  hung,
);
const threads = [0, 1].map(() => stroke(7, PAPER, hung));
play((t) => {
  const u = travel(t, GROW, 0.75);
  const c = travel(t, CLICK, CLICK + 0.5);
  const off = travel(t, OUT, DUR - 0.18);
  put(body, { d: off > 0 ? shrink(off) : c > 0 ? change(c) : swell(u) });
  // 2 PATH: the pull, slowly down, then let go. What hangs swings a little from the twig.
  const pull = 46 * travel(t, PULL, CLICK - 0.03) * (1 - spring(t - CLICK + 0.03, 3, 0.35));
  const swing =
    5 * ring(t - 0.55, 0.9, 1.6) * (1 - travel(t, PULL - 0.3, PULL)) +
    2.2 * ring(t - CLICK - 0.05, 1, 1.5) * (1 - travel(t, OUT - 0.3, OUT));
  put(hung, { transform: `translate(0 ${pull.toFixed(2)}) rotate(${swing.toFixed(3)} 540 470)` });
  // The stem is the cord: its top climbs out of the picture while the twig leaves.
  const over = travel(t, CLICK, CLICK + 0.45),
    away = leave(t, OUT + 0.2, DUR - 0.04);
  const top = mix(602 + 0.4 * pull, 372, over);
  const foot = mix(mix(840, 726, u), 740, c) - 440 * leave(t, OUT + 0.08, DUR - 0.12);
  put(stem, {
    d: `M540 ${top - pull}C${mix(560, 540, c)} ${mix(650, 660, c)} 540 ${foot - 40} 540 ${foot}`,
    opacity: u > 0.1 && foot > top ? 1 : 0,
    "stroke-width": mix(17, 11, c),
  });
  const come = arrive(t, 0, 0.45);
  // The branch is the ceiling: it straightens and goes on across the picture.
  const bent = (y) => mix(y, 372, over);
  const tipX = mix(mix(1130, 520, come), -40, over),
    slide = 1300 * away;
  put(twig, {
    d: `M${1130 + slide} ${bent(520)}C${mix(900, 740, over) + slide} ${bent(560)} ${mix(700, 350, over) + slide} ${bent(560)} ${tipX + slide} ${bent(mix(520, 606, come) + 0.4 * pull)}`,
  });
  const s = Math.max(0, t - CLICK - 0.02);
  const size = spring(t - 0.6, 2, 0.5);
  const flutter = Math.sin(s * 7);
  put(leaf, {
    transform: `translate(${556 + 170 * s + 60 * flutter} ${640 + 0.5 * pull + 900 * s * s}) rotate(${-18 + 6 * ring(t - 0.7, 1.4, 2) + 70 * flutter * Math.min(1, s * 3)}) scale(${(size * 1.05).toFixed(4)})`,
  });
  // The cap grows down out of the foot of the cord.
  const k = travel(t, CLICK + 0.1, CLICK + 0.45),
    lift = foot - 740;
  put(cap, {
    d: `M${540 - 62 * k} ${700 + lift}L${540 + 62 * k} ${700 + lift}L${540 + 62 * k} ${700 + 74 * k + lift}L${540 - 62 * k} ${700 + 74 * k + lift}Z`,
    opacity: k > 0.02 && foot > 420 ? 1 : 0,
  });
  threads.forEach((p, i) => {
    put(p, {
      d: `M${540 - 66 * k} ${724 + 26 * i + lift}L${540 + 66 * k} ${716 + 26 * i + lift}`,
      opacity: k > 0.6 && foot > 420 ? 1 : 0,
    });
  });
  const lit = travel(t, 0.7, 1.0) * (1 - travel(t, OUT - 0.1, OUT + 0.1));
  put(shine, {
    d: `M${mix(420, 430, c)} ${mix(1150, 1130, c)}C${mix(400, 408, c)} ${mix(1100, 1080, c)} ${mix(410, 420, c)} ${mix(1050, 1020, c)} ${mix(446, 460, c)} ${mix(1012, 980, c)}`,
    opacity: lit > 0.05 ? 1 : 0,
    "stroke-width": 17 * lit,
  });
  rays.forEach((p, i) => {
    const a = ((-20 + i * 27.5) * Math.PI) / 180;
    const r =
      spring(t - CLICK - 0.38 - 0.018 * Math.abs(i - 4), 2.4, 0.5) *
      (1 - travel(t, OUT - 0.15, OUT + 0.08));
    const from = 250,
      long = (i % 2 ? 62 : 96) * r;
    const at = (d) => `${540 + d * Math.cos(a)} ${1064 + d * Math.sin(a)}`;
    put(p, {
      d: `M${at(from + 40 * (1 - r))}L${at(from + long + 40 * (1 - r))}`,
      opacity: r > 0.05 ? 1 : 0,
    });
  });
});
