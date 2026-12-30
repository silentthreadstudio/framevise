/** The boards that pass through the frame: the drawn film, the idea, the films, the yes, the place it runs. */
import {
  chance,
  clamp,
  cover,
  type Pen,
  type Point,
  pencil,
  poly,
  ring,
  sheetOf,
  sow,
  write,
} from "./draw.ts";
import type { Media } from "./media.ts";
import { frame, S } from "./state.ts";

const CORAL = "#fd6152";

/** One board: it is wiped in from the left and out to the right. */
function board(g: Pen, into: number, out: number, paint: (g: Pen) => void) {
  if (into <= 0.001 || out >= 0.999) return;
  const r = frame();
  g.save();
  g.translate(r.x, r.y);
  g.scale(r.k, r.k);
  g.beginPath();
  g.rect(1080 * out, 0, 1080 * (into - out), 1350);
  g.clip();
  paint(g);
  g.restore();
  const wipe = into < 0.999 ? into : out > 0.001 ? out : undefined;
  if (wipe !== undefined) {
    g.fillStyle = "#ece8e1";
    g.fillRect(r.x + r.w * wipe - 1.5, r.y - 10, 3, r.h + 20);
  }
}

/** The film as the Film Plan shows it: grey shapes, with real seconds and the film's own song. */
function plan(g: Pen, clock: number, loudness: number[]) {
  const beat = Math.floor(clock * 8) / 8;
  const line = "#24221f";
  g.fillStyle = "#34322f";
  g.fillRect(0, 0, 1080, 1350);
  g.fillStyle = "rgba(236,232,225,.07)";
  for (let x = 0; x <= 1080; x += 90) g.fillRect(x - 1, 0, 2, 1350);
  for (let y = 0; y <= 1350; y += 90) g.fillRect(0, y - 1, 1080, 2);
  g.setLineDash([18, 14]);
  g.strokeStyle = "rgba(236,232,225,.28)";
  g.lineWidth = 3;
  g.strokeRect(54, 68, 972, 1214);
  g.beginPath();
  g.arc(540, 465, 250, 0, 7);
  g.stroke();
  g.setLineDash([]);
  const slab = (y0: number, y1: number, fill: string) =>
    poly(
      g,
      [
        [0, y0],
        [1080, y1],
        [1080, 1350],
        [0, 1350],
      ],
      fill,
      line,
      5,
    );
  slab(700, 610, "#5c5852");
  slab(800, 930, "#77726a");
  slab(1090, 990, "#928c81");
  for (const [x, y] of [
    [150, 830],
    [230, 850],
    [880, 900],
  ] as Point[]) {
    poly(
      g,
      [
        [x, y - 150],
        [x + 55, y],
        [x - 55, y],
      ],
      "#45423d",
      line,
      5,
    );
  }
  g.fillStyle = "#c9c2b5";
  g.fillRect(720, 780, 110, 90);
  poly(
    g,
    [
      [705, 782],
      [775, 720],
      [845, 782],
    ],
    "#a49d90",
    line,
    5,
  );
  write(g, "house", 775, 912, 32, "#e6e0d4", { mono: true, align: "center" });
  write(g, "hill", 150, 1010, 32, "#2b2925", { mono: true });
  g.strokeStyle = "#e6e0d4";
  g.lineWidth = 7;
  for (let i = 0; i < 9; i += 1) {
    const x = ((i * 137 + beat * 90) % 1180) - 50;
    const y = 250 + ((i * 83) % 300);
    g.beginPath();
    g.moveTo(x - 22, y - 12);
    g.lineTo(x, y + 4);
    g.lineTo(x + 22, y - 12);
    g.stroke();
  }
  g.fillStyle = "#161514";
  g.fillRect(54, 96, 330, 62);
  write(g, "FILM PLAN", 76, 139, 36, "#efe7d5", { mono: true });
  const two = (n: number) => String(n).padStart(2, "0");
  const seconds = `0:${two(12 + Math.floor(clock % 5))}:${two(Math.floor(clock * 30) % 30)}`;
  write(g, seconds, 1006, 139, 36, "#efe7d5", { mono: true, align: "right" });
  g.fillStyle = "#161514";
  g.fillRect(54, 1150, 972, 132);
  const head = (clock * 0.13) % 1;
  for (let i = 0; i < 120; i += 1) {
    const h = 8 + (loudness[200 + i * 2] ?? 0) * 96;
    g.fillStyle = i / 120 < head ? "#ece8e1" : "#8b857b";
    g.fillRect(70 + i * 7.8, 1216 - h / 2, 5, h);
  }
  g.fillStyle = "#efe7d5";
  g.fillRect(70 + head * 936, 1158, 4, 116);
}

/** What the director refused lies beside the film and falls away. */
function takes(g: Pen, media: Media) {
  if (S.cards <= 0 || S.fall >= 1) return;
  const sink = S.fall * S.fall * 1100;
  g.fillStyle = `rgba(12,11,11,${0.72 * clamp(S.cards * 3) * (1 - S.fall)})`;
  g.fillRect(0, 0, 1080, 1350);
  for (let i = 0; i < 4; i += 1) {
    const kept = i === 3;
    const f = kept ? clamp(S.strike) : clamp(S.cards * 2.2 - i * 0.6);
    if (f <= 0) continue;
    const x = 28 + i * 260;
    const tall = 120 + i * 112;
    const top = 1350 - tall + sink;
    const y = top - 288 - (1 - f) * (1 - f) * 700;
    g.fillStyle = kept ? "#efe7d5" : "#2a2825";
    g.fillRect(x, top, 244, tall + 40);
    g.fillStyle = "rgba(255,250,240,.14)";
    g.fillRect(x, top, 244, 6);
    g.fillStyle = "#201f1c";
    g.fillRect(x + 7, y, 230, 286);
    if (kept) media.scene(g, 12.4, x + 7, y, 230, 286);
    else if (media.takes) cover(g, media.takes, x + 7, y, 230, 286, [i * 300, 0, 300, 375]);
    g.lineWidth = 6;
    g.strokeStyle = kept ? "#efe7d5" : "#8b857b";
    g.strokeRect(x + 7, y, 230, 286);
    if (kept) {
      write(g, "the film", x + 122, top + 62, 38, "#24201a", { weight: 600, align: "center" });
    } else {
      g.fillStyle = "#f0c33c";
      g.beginPath();
      g.roundRect(x + 22, top + 26, 96, 56, 8);
      g.fill();
      write(g, "no", x + 70, top + 65, 40, "#1f1804", { weight: 600, align: "center" });
    }
  }
}

/** Three films it could be, drawn by hand: a sun, a wheel, a record. */
const ideas = (() => {
  let drawn: HTMLCanvasElement[] | undefined;
  return () => {
    drawn ??= ["A  a sun", "B  a wheel", "C  a record"].map((name, i) => {
      const [canvas, g] = sheetOf(600, 760);
      sow(31 + i);
      g.fillStyle = "#f6f0e0";
      g.fillRect(0, 0, 600, 760);
      for (let n = 0; n < 1400; n += 1) {
        g.fillStyle = `rgba(120,105,80,${chance() * 0.18})`;
        g.fillRect(chance() * 600, chance() * 760, 2, 2);
      }
      const hatch = (x: number, y: number, w: number, h: number, a = 0.35) => {
        for (let k = 0; k < w; k += 14) {
          pencil(
            g,
            [
              [x + k, y + h],
              [x + k + 24, y],
            ],
            1.5,
            `rgba(70,62,50,${a})`,
          );
        }
      };
      const circle = (x: number, y: number, r: number) => {
        g.fillStyle = "rgba(236,106,72,.85)";
        g.beginPath();
        g.arc(x, y, r, 0, 7);
        g.fill();
        pencil(g, ring(x, y, r * 1.04), 3);
      };
      if (i === 0) {
        circle(300, 230, 88);
        for (const r of [130, 175]) pencil(g, ring(300, 230, r), 2);
        pencil(
          g,
          [
            [20, 470],
            [120, 400],
            [200, 450],
            [330, 340],
            [430, 430],
            [580, 390],
          ],
          5,
        );
        pencil(
          g,
          [
            [20, 560],
            [170, 500],
            [300, 570],
            [450, 510],
            [580, 540],
          ],
          5,
        );
        hatch(40, 570, 500, 70);
        pencil(
          g,
          [
            [470, 520],
            [470, 460],
            [505, 430],
            [540, 460],
            [540, 520],
            [470, 520],
          ],
          4,
        );
      }
      if (i === 1) {
        circle(380, 470, 105);
        pencil(g, ring(160, 470, 105), 4);
        for (let a = 0; a < 6.2; a += 0.52) {
          pencil(
            g,
            [
              [160, 470],
              [160 + Math.cos(a) * 100, 470 + Math.sin(a) * 100],
            ],
            1.5,
          );
        }
        pencil(
          g,
          [
            [160, 470],
            [255, 350],
            [355, 345],
            [380, 470],
            [255, 470],
            [160, 470],
          ],
          5,
        );
        pencil(
          g,
          [
            [255, 350],
            [255, 470],
          ],
          5,
        );
        pencil(
          g,
          [
            [355, 345],
            [335, 300],
            [385, 295],
          ],
          5,
        );
        const town: Point[] = [
          [30, 200],
          [30, 120],
          [75, 80],
          [120, 120],
          [120, 200],
          [160, 200],
          [160, 90],
          [230, 90],
          [230, 200],
          [300, 200],
          [300, 130],
          [350, 95],
          [400, 130],
          [400, 200],
          [570, 200],
        ];
        pencil(g, town, 3);
        pencil(
          g,
          [
            [20, 590],
            [580, 575],
          ],
          4,
        );
      }
      if (i === 2) {
        for (const r of [250, 220, 190, 160, 130]) pencil(g, ring(300, 330, r), r === 250 ? 5 : 2);
        circle(300, 330, 86);
        pencil(
          g,
          [
            [540, 70],
            [520, 250],
            [420, 330],
          ],
          6,
        );
        hatch(395, 320, 60, 45, 0.8);
      }
      pencil(
        g,
        [
          [40, 660],
          [560, 655],
        ],
        2,
      );
      write(g, name, 48, 712, 34, "#3f3a31", { mono: true });
      return canvas;
    });
    return drawn;
  };
})();

function idea(g: Pen) {
  g.fillStyle = "#efe7d5";
  g.fillRect(0, 0, 1080, 1350);
  g.fillStyle = "rgba(95,135,190,.22)";
  for (let y = 150; y < 1300; y += 72) g.fillRect(0, y - 1, 1080, 2);
  g.fillStyle = "rgba(236,106,72,.4)";
  g.fillRect(95, 0, 2, 1350);
  write(g, "the idea, as you say it", 140, 150, 34, "#5c5448", { mono: true });
  const [a, b] = ["We follow one", "coral circle"];
  const n = Math.round(S.typed * (a.length + b.length));
  write(g, a.slice(0, n), 140, 300, 104, "#24201a", { weight: 600 });
  write(g, b.slice(0, Math.max(0, n - a.length)), 140, 416, 104, "#24201a", { weight: 600 });
  ideas().forEach((drawing, i) => {
    const f = clamp(S.fan * 1.6 - i * 0.3);
    if (f <= 0) return;
    const [w, h] = [318, 403];
    g.save();
    g.translate(46 + i * 335 + w / 2, 600 + (1 - f) * 520 + (i ? 0 : -24 * S.pick) + h / 2);
    g.rotate((i - 1) * 0.045 * f);
    g.globalAlpha = i ? 1 - 0.45 * S.pick : 1;
    Object.assign(g, { shadowColor: "rgba(40,30,20,.35)", shadowBlur: 30, shadowOffsetY: 16 });
    g.drawImage(drawing, -w / 2, -h / 2, w, h);
    g.shadowColor = "transparent";
    if (!i && S.pick > 0) {
      g.strokeStyle = "#f0c33c";
      g.lineWidth = 12 * S.pick;
      g.strokeRect(-w / 2 - 8, -h / 2 - 8, w + 16, h + 16);
    }
    g.restore();
  });
  if (S.pick > 0) {
    g.globalAlpha = clamp(S.pick);
    g.fillStyle = "#f0c33c";
    g.fillRect(58, 1030, 296, 68);
    write(g, "your pick", 206, 1076, 40, "#1f1804", { weight: 600, align: "center" });
    g.globalAlpha = 1;
  }
}

/** Three kinds of films, each running. */
function films(g: Pen, clock: number, media: Media) {
  g.fillStyle = "#161514";
  g.fillRect(0, 0, 1080, 1350);
  const card = (x: number, y: number, w: number, h: number, name: string, paint: () => void) => {
    g.fillStyle = "#211f1d";
    g.fillRect(x, y, w, h);
    g.save();
    g.beginPath();
    g.rect(x, y, w, h - 72);
    g.clip();
    paint();
    g.restore();
    write(g, name, x + 26, y + h - 24, 36, "#ece8e1");
    g.strokeStyle = "rgba(236,232,225,.18)";
    g.lineWidth = 3;
    g.strokeRect(x, y, w, h);
  };
  const clip = (id: string, x: number, y: number, w: number, h: number) => {
    const now = media.wall[id]?.now;
    if (now) cover(g, now, x, y, w, h);
  };
  card(0, 40, 525, 700, "motion graphics", () =>
    media.scene(g, 19.5 + (clock % 3), 0, 40, 525, 628),
  );
  card(555, 40, 525, 700, "a film with a voice", () => clip("juno", 555, 40, 525, 628));
  card(0, 772, 1080, 540, "a film that explains", () => clip("llm", 0, 772, 1080, 468));
}

/** The step opens on the director's own words and on nothing else. */
function yes(g: Pen) {
  g.fillStyle = "#efe7d5";
  g.fillRect(0, 0, 1080, 1350);
  write(g, "at the end of a step", 90, 190, 36, "#5c5448", { mono: true });
  write(g, "It needs your", 90, 310, 96, "#24201a", { weight: 600 });
  write(g, "yes", 74, 640, 400, "#24201a", { weight: 600 });
  const real = clamp(S.said);
  if (real < 0.5) {
    g.fillStyle = "#201f1c";
    g.fillRect(90, 880, 900, 200);
    g.fillStyle = "#ece8e1";
    g.fillRect(90, 880, 18, 200);
    g.lineWidth = 8;
    g.strokeStyle = "#ece8e1";
    g.beginPath();
    g.arc(188, 948, 30, 0, 7);
    g.moveTo(167, 969);
    g.lineTo(209, 927);
    g.stroke();
    write(g, "The agent says yes", 244, 970, 64, "#ece8e1", { weight: 600 });
    write(g, "The user never wrote these words.", 150, 1040, 42, "#b4aea4");
    return;
  }
  g.save();
  g.translate(540, 980);
  g.scale(0.9 + 0.1 * real, 0.9 + 0.1 * real);
  g.fillStyle = "#24201a";
  g.fillRect(-450, -100, 900, 200);
  write(g, "You say yes", -400, -10, 72, "#efe7d5", { weight: 600 });
  write(g, "The next step opens.", -400, 58, 42, "#efe7d5");
  g.restore();
}

function run(g: Pen, clock: number) {
  g.fillStyle = "#121212";
  g.fillRect(0, 0, 1080, 1350);
  g.save();
  Object.assign(g, { shadowColor: "rgba(0,0,0,.6)", shadowBlur: 60, shadowOffsetY: 28 });
  g.fillStyle = "#23211f";
  g.beginPath();
  g.roundRect(30, 90, 1020, 690, 26);
  g.fill();
  g.restore();
  g.fillStyle = "#55514b";
  for (let i = 0; i < 3; i += 1) {
    g.beginPath();
    g.arc(84 + i * 46, 140, 14, 0, 7);
    g.fill();
  }
  write(g, "your agent, in your terminal", 1000, 152, 30, "#b4aea4", {
    mono: true,
    align: "right",
  });
  const t = clamp((clock % 8) / 3.2 + S.run * 0.2);
  ["next", "show plan", "wait plan", "yes plan"].forEach((words, i) => {
    const show = clamp(t * 4.4 - i);
    if (show <= 0) return;
    const line = `framevise ${words}`;
    write(g, "$", 90, 290 + i * 118, 50, "#8db4e2", { mono: true });
    const typed = line.slice(0, Math.ceil(line.length * show));
    write(g, typed, 150, 290 + i * 118, 50, "#ece8e1", { mono: true });
  });
  const host = (x: number, name: string) => {
    g.strokeStyle = "#ece8e1";
    g.lineWidth = 4;
    g.beginPath();
    g.roundRect(x, 850, 480, 108, 12);
    g.stroke();
    write(g, name, x + 240, 920, 48, "#ece8e1", { align: "center" });
  };
  host(30, "Claude Code");
  host(570, "OpenCode");
  g.fillStyle = "#201f1c";
  g.beginPath();
  g.roundRect(30, 1030, 1020, 250, 26);
  g.fill();
  write(g, "waiting for you", 80, 1100, 34, "#f0c33c", { mono: true });
  write(g, "Film Plan", 80, 1180, 62, "#ece8e1", { weight: 600 });
  g.fillStyle = "#ec6a48";
  g.beginPath();
  g.roundRect(680, 1118, 320, 100, 12);
  g.fill();
  write(g, "Yes, go on", 840, 1184, 48, "#1b0b05", { weight: 600, align: "center" });
}

export const anyBoard = () =>
  (S.plan > 0 && S.planOut < 1) ||
  (S.idea > 0 && S.ideaOut < 1) ||
  S.make > 0 ||
  S.yes > 0 ||
  (S.run > 0 && S.runOut < 1);

export function boards(g: Pen, clock: number, media: Media, loudness: number[]) {
  board(g, S.plan, S.planOut, (g) => {
    plan(g, clock, loudness);
    takes(g, media);
  });
  board(g, S.idea, S.ideaOut, idea);
  board(g, S.make, S.makeOut, (g) => films(g, clock, media));
  board(g, S.yes, S.yesOut, yes);
  board(g, S.run, S.runOut, (g) => run(g, clock));
  const r = frame();
  if (S.box > 0) mark(g, r);
  if (S.chips > 0 && S.chips < 1) chips(g, r);
}

/** The yellow box a director draws around what bothers him. */
function mark(g: Pen, r: ReturnType<typeof frame>) {
  const near = 1 + 0.35 * (1 - S.box * S.box * (3 - 2 * S.box));
  const [w, h] = [460 * r.k * near, 420 * r.k * near];
  const x = r.x + 540 * r.k - w / 2;
  const y = Math.max(r.y + S.wy * r.k, r.y + h / 2 + 32) - h / 2;
  g.save();
  g.globalAlpha = S.box;
  g.strokeStyle = "#f0c33c";
  g.lineWidth = 3;
  g.strokeRect(x, y, w, h);
  g.fillStyle = "#f0c33c";
  g.beginPath();
  g.roundRect(x, y - 26, 24, 22, 4);
  g.fill();
  write(g, S.wy > 400 && S.cards === 0 ? "1" : "3", x + 8, y - 10, 14, "#1f1804", { mono: true });
  g.restore();
}

/** What flies off when the circle lands. */
function chips(g: Pen, r: ReturnType<typeof frame>) {
  const c = S.chips;
  for (let i = 0; i < 60; i += 1) {
    const q = ((i * 9301 + 49297) % 233280) / 233280;
    const q2 = ((i * 4021 + 777) % 9973) / 9973;
    const a = -Math.PI * (0.05 + 0.9 * q);
    const far = 260 + q2 * 620;
    g.save();
    g.globalAlpha = 1 - clamp((c - 0.6) / 0.4);
    const x = 600 + Math.cos(a) * far * c * (1.4 + q2 * 0.4);
    const y = 634 + Math.sin(a) * far * c + 900 * c * c;
    const size = (6 + q2 * 12) * r.k;
    const corners = [0, 2.1, 4.2].map((step): Point => {
      const turn = q * 9 + c * 7 + step;
      return [r.x + x * r.k + Math.cos(turn) * size, r.y + y * r.k + Math.sin(turn) * size];
    });
    poly(g, corners, i % 4 ? CORAL : "#efe7d5");
    g.restore();
  }
}
