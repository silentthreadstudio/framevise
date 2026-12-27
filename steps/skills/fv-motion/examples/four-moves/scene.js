// Four small scenes. In each one the same thing happens twice: top without the skill, bottom with it.
const { arrive, leave, travel, constant } = fvEase,
  { spring, sum, shake } = fvSpring,
  { row, wave } = fvOrder,
  { reach, carry } = fvHand;
const STARTS = [0, 3.4, 6.9, 10],
  END = 14.6,
  PAPER = "#f4efe6",
  INK = "#1d1b19",
  RED = "#ff4b2b",
  SOFT = "#d8d0c2",
  view = document.getElementById("c").getContext("2d");
const off = Object.assign(document.createElement("canvas"), { width: 1080, height: 1350 }),
  g = off.getContext("2d");
const box = (x, y, w, h, r, c, turn = 0) => {
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  g.fillStyle = c;
  g.beginPath();
  g.roundRect(-w / 2, -h / 2, w, h, r);
  g.fill();
  g.restore();
};
const ball = (x, y, r, c) => {
  g.fillStyle = c;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
};
const say = (s, x, y, size, c = INK, side = "left") => {
  g.font = `${size}px system-ui, sans-serif`;
  g.fillStyle = c;
  g.textAlign = side;
  g.fillText(s, x, y);
};
const arrow = (x, y, k) => {
  g.save();
  g.translate(x, y);
  g.scale(3.1 * k, 3.1 * k);
  g.beginPath();
  [
    [0, 0],
    [0, 24],
    [5.6, 18.6],
    [9.6, 27.4],
    [14, 25.4],
    [10, 16.8],
    [17.6, 16.4],
  ].forEach((p, i) => {
    g[i ? "lineTo" : "moveTo"](...p);
  });
  g.closePath();
  g.lineJoin = "round";
  g.lineWidth = 3.4;
  g.strokeStyle = PAPER;
  g.stroke();
  g.fillStyle = RED;
  g.fill();
  g.restore();
};

// 1. The same way and the same time, four curves. The marks are where it was, every 1/15 s: wide gaps are fast.
function easing(t) {
  const rows = [
    ["constant", constant, "a machine"],
    ["arrive", arrive, "it was sent to you"],
    ["leave", leave, "it escapes"],
    ["travel", travel, "somebody carries it"],
  ];
  rows.forEach(([name, f, says], i) => {
    const y = 390 + i * 235,
      a = 0.7,
      long = 1.5,
      X = (s) => 130 + 820 * f((s - a) / long);
    say(name, 90, y - 74, 44);
    say(says, 990, y - 74, 34, "#8b8375", "right");
    box(540, y, 900, 6, 3, SOFT);
    for (let s = a; s < Math.min(t, a + long); s += 1 / 15) ball(X(s), y, 9, "#b9af9d");
    ball(X(t), y, 38, i ? RED : INK);
  });
}
// 2. The same block falls on the same shelf. Top: it stops and nobody notices. Bottom: gravity, and everybody notices.
function weight(t) {
  const hit = 1.55,
    plank = (y, turn = 0) => box(540, y, 860, 26, 8, INK, turn);
  {
    const y = 690;
    plank(y);
    [240, 330, 760, 850].forEach((x, i) => {
      box(x, y - 13 - 30, 52, 60, 8, i % 2 ? "#b9af9d" : SOFT);
    });
    box(540, 330 + (y - 13 - 85 - 330) * travel((t - 0.8) / 0.75), 190, 170, 16, RED);
  }
  {
    const y0 = 1190,
      s = t - hit,
      land = spring({ mass: 4, stiffness: 500, damping: 40, velocity: 9 }),
      sag = s > 0 ? 34 * land(s) : 0,
      high = y0 - 13 - 85,
      G = (2 * (high - 830)) / (hit - 0.95) ** 2;
    const d = Math.max(0, Math.min(t, hit) - 0.95),
      up =
        -26 *
        travel((t - 0.55) / 0.35) *
        (t < 0.95 ? 1 : Math.max(0, 1 - ((t - 0.95) / 0.12) ** 2)),
      sq = s > 0 ? 0.13 * Math.exp(-11 * s) * Math.cos(20 * s) : 0;
    const Y = (x) => y0 + sag * (1 - (Math.abs(x - 540) / 520) ** 2);
    g.strokeStyle = INK;
    g.lineWidth = 26;
    g.lineCap = "round";
    g.beginPath();
    for (let x = 118; x <= 962; x += 12) g.lineTo(x, Y(x));
    g.stroke();
    [240, 330, 760, 850].forEach((x, i) => {
      const far = Math.abs(x - 540),
        at = s - far / 5200,
        v = 820 - far * 1.05,
        T = (2 * v) / 3600,
        u = at > 0 && at < T ? v * at - 1800 * at * at : 0,
        again = at > T ? 0.09 * shake(at - T, 34, 9) : 0,
        side = x < 540 ? -1 : 1;
      box(
        x + side * 16 * arrive(at / T),
        Y(x) - 43 - u,
        52,
        60,
        8,
        i % 2 ? "#b9af9d" : SOFT,
        side * (u ? 0.16 * Math.sin((Math.PI * at) / T) : 0) + again,
      );
    });
    const w = 190 * (1 + sq),
      h = 170 / (1 + sq),
      bottom = t < hit ? 830 + 85 + up + 0.5 * G * d * d : Y(540) - 13;
    box(540, bottom - h / 2, w, h, 16, RED);
  }
}
// 3. One piece pushes in. Top: all answer together. Bottom: the push runs through them.
const grid = Array.from({ length: 24 }, (_, i) => ({
  x: 390 + (i % 6) * 105,
  y: Math.floor(i / 6) * 105 - 157,
}));
const soon = wave(grid, { x: 285, y: 0 }, { speed: 3000 });
function together(t) {
  [
    [500, false],
    [1050, true],
  ].forEach(([y, good]) => {
    const s = spring({ mass: 2, stiffness: 420, damping: 27 }),
      a = 1.1,
      inn = good
        ? spring({ mass: 2, stiffness: 420, damping: 32, velocity: 4 })(t - a)
        : travel((t - a + 0.1) / 0.5);
    let wall = 0; // nothing passes through its neighbour
    grid.forEach((p, i) => {
      const far = 1 - (p.x - 390) / 900,
        k = good ? s(t - a - 0.05 - soon[i]) : travel((t - a + 0.1) / 0.5),
        bow = good ? p.y * 0.16 * s(t - a - 0.05 - soon[i]) * far : 0;
      if (i % 6 === 0) wall = good ? -90 + 375 * inn + 75 + 45 : 0;
      const x = Math.max(p.x + 78 * k * (good ? 0.72 + 0.28 * far : 1) - 20, wall);
      wall = good ? x + 84 : 0;
      box(
        x,
        y + p.y + bow,
        74,
        74,
        16,
        good && i === 9 ? "#b9af9d" : i % 5 ? SOFT : "#b9af9d",
        good ? 0.09 * shake(t - a - 0.05 - soon[i], 19, 6) * (p.y > 0 ? 1 : -1) : 0,
      );
    });
    box(-90 + 375 * inn, y, 150, 400, 24, RED);
  });
}
// 4. The same job: take the card to its place. Top: one curve. Bottom: a hand.
function pointer(t) {
  const home = [270, 0],
    goal = [800, -10];
  [
    [540, false],
    [1090, true],
  ].forEach(([y, good]) => {
    const wait = [560, 175],
      hold = [home[0] + 60, home[1] + 40],
      drop = [goal[0] + 60, goal[1] + 40];
    let p,
      card = home,
      down = 0,
      near = 0,
      tilt = 0,
      lift = 0;
    if (!good) {
      p =
        t < 1.6
          ? [0, 1].map((j) => wait[j] + (hold[j] - wait[j]) * travel((t - 0.8) / 0.8))
          : [0, 1].map((j) => hold[j] + (drop[j] - hold[j]) * travel((t - 1.6) / 1));
      if (t >= 1.6) card = [p[0] - 60, p[1] - 40];
    } else {
      const press = 1.78,
        go = press + 0.07,
        let_ = 3.12;
      p =
        t < go
          ? reach(t - 0.7, wait, hold, { seconds: 0.86, bow: 1 })
          : carry(t - go, hold, drop, { seconds: 0.98, bow: -1.6 });
      if (t > let_ + 0.12) p = reach(t - let_ - 0.12, drop, [905, 190], { seconds: 0.8, bow: 0.8 });
      down = t > press && t < let_ ? 1 : 0;
      lift = arrive((t - press) / 0.16) * (1 - arrive((t - let_) / 0.14));
      if (t >= go) {
        const q = carry(Math.min(t, let_) - go - 0.012, hold, drop, { seconds: 0.98, bow: -1.6 }),
          b = carry(Math.min(t, let_) - go - 0.052, hold, drop, { seconds: 0.98, bow: -1.6 });
        card = [q[0] - 60, q[1] - 40];
        tilt = Math.max(-0.16, Math.min(0.16, (q[0] - b[0]) / 420));
      }
      near = arrive((t - 2.12) / 0.25);
      const snap = spring({ stiffness: 420, damping: 24 })(t - let_);
      if (t > let_)
        card = [card[0] + (goal[0] - card[0]) * snap, card[1] + (goal[1] - card[1]) * snap];
    }
    g.save();
    g.setLineDash([16, 14]);
    g.lineWidth = 5;
    g.strokeStyle = near ? INK : "#b9af9d";
    g.beginPath();
    const e = 10 * near;
    g.roundRect(goal[0] - 120 - e, y + goal[1] - 150 - e, 240 + 2 * e, 300 + 2 * e, 26);
    g.stroke();
    g.restore();
    if (lift) {
      g.globalAlpha = 0.16 * lift;
      box(card[0] + 10, y + card[1] + 30 * lift, 220, 280, 26, INK, tilt);
      g.globalAlpha = 1;
    }
    g.save();
    g.translate(card[0] + 60, y + card[1] + 40 - 6 * lift);
    g.rotate(tilt);
    g.scale(1 + 0.04 * lift, 1 + 0.04 * lift);
    g.translate(-card[0] - 60, -y - card[1] - 40); // it hangs from where it is held
    box(card[0], y + card[1], 220, 280, 22, INK);
    ball(card[0], y + card[1] - 40, 46, SOFT);
    box(card[0], y + card[1] + 60, 130, 16, 8, "#6d675d");
    box(card[0] - 20, y + card[1] + 92, 90, 16, 8, "#6d675d");
    g.restore();
    arrow(p[0], y + p[1], 1 - 0.13 * down);
  });
}
const SCENES = [
  ["Easing", easing],
  ["Weight", weight],
  ["One after another", together],
  ["A human pointer", pointer],
];
function draw(t) {
  const n = STARTS.filter((x) => x <= t).length - 1,
    s = t - STARTS[n] + 0.2;
  g.globalAlpha = 1;
  g.fillStyle = PAPER;
  g.fillRect(0, 0, 1080, 1350);
  const mask = () => {
    say(`${n + 1}`, 90, 150, 64, RED);
    say(SCENES[n][0], 150, 150, 64);
  };
  SCENES[n][1](s);
  mask();
  if (n) {
    const y = [0, [300, 800], [262, 812], [330, 880]][n];
    say("without", 990, y[0], 34, "#8b8375", "right");
    say("with", 990, y[1], 34, RED, "right");
  }
}
// many instants in one picture, so that fast things blur as in a film
function render(t, many = 8) {
  for (let i = 0; i < many; i++) {
    draw(Math.min(END - 1e-4, t + (i / many) * (0.5 / 60) * 1.6));
    view.globalAlpha = 1 / (i + 1);
    view.drawImage(off, 0, 0);
  }
}
