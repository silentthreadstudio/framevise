/** The first screen: films floating in depth. The camera goes in among them, and one comes forward. */
import { clamp, lerp, lot, type Pen, type Picture, sheetOf, sizeOf, smooth } from "./draw.ts";
import type { Clip, Media } from "./media.ts";
import { places, screen } from "./state.ts";

/** The first screen's share of the scroll, and where the film behind it is picked up. */
export const HERO = 4.8;
export const PICKUP = 4.2;

type Hung = [film: string, depth: number, x: number, y: number, height: number];
/** x and y in half screens, at the depth where the film is met. */
const HUNG: Hung[] = [
  ...([
    ["noes", 2.3, -1.0, -0.38, 0.86],
    ["lio", 2.9, 1.12, 0.86, 0.78],
    ["brota", 4.0, -0.55, 0.78, 0.5],
    ["cursor", 4.3, 0.62, -0.8, 0.8],
  ] as Hung[]),
  ...([
    ["orbe", 5.2, -1.05, 0.2, 0.9],
    ["llm", 5.9, 1.08, -0.5, 0.85],
    ["juno", 6.7, -0.42, -0.82, 0.72],
    ["brota", 7.1, 0.7, 0.8, 0.72],
  ] as Hung[]),
  ...([
    ["bricks", 8.3, -1.0, -0.6, 0.88],
    ["lio", 8.8, 1.02, 0.55, 0.9],
    ["bricks", 9.6, 0.1, -0.98, 0.55],
    ["juno", 10.3, -0.85, 0.66, 0.84],
  ] as Hung[]),
  ...([
    ["cursor", 11.0, 1.05, -0.56, 0.86],
    ["llm", 11.9, -1.12, 0.05, 0.8],
    ["orbe", 12.7, 0.85, 0.62, 0.82],
    ["bricks", 13.8, -0.7, -0.7, 0.9],
  ] as Hung[]),
  ...([
    ["sign", 14.6, -0.8, 0.74, 0.9],
    ["brota", 15.4, 0.8, -0.72, 0.55],
    ["lio", 16.6, 1.2, 0.2, 0.9],
    ["cursor", 17.4, -1.2, -0.2, 0.9],
  ] as Hung[]),
  ...([
    ["juno", 2.6, -0.82, 0.82, 0.8],
    ["bricks", 3.4, 1.16, -0.86, 0.86],
    ["llm", 3.6, -1.18, 0.12, 0.9],
    ["sign", 5.5, 0.2, 0.98, 0.8],
  ] as Hung[]),
  ...([
    ["noes", 6.3, -0.2, -1.0, 0.8],
    ["cursor", 7.6, -1.15, 0.15, 0.95],
    ["orbe", 9.2, -0.55, 0.9, 0.85],
    ["sign", 10.0, 0.72, -0.85, 0.9],
  ] as Hung[]),
];

const shadow = (() => {
  let drawn: HTMLCanvasElement | undefined;
  return () => {
    if (!drawn) {
      const [canvas, g] = sheetOf(160, 190);
      Object.assign(g, { shadowColor: "rgba(0,0,0,.85)", shadowBlur: 28, fillStyle: "#000" });
      g.fillRect(30, 35, 100, 125);
      drawn = canvas;
    }
    return drawn;
  };
})();

/** A small copy of a still, for films far away: they are out of focus there. */
const softened = new WeakMap<Clip, HTMLCanvasElement>();
function soft(clip: Clip): Picture | undefined {
  if (!clip.still) return undefined;
  let small = softened.get(clip);
  if (!small) {
    const [canvas, g] = sheetOf(96, 120);
    g.imageSmoothingQuality = "high";
    g.drawImage(clip.still, 0, 0, 96, 120);
    softened.set(clip, canvas);
    small = canvas;
  }
  return small;
}

/** Fills with a picture; where there is none, a quiet surface. */
function put(g: Pen, picture: Picture | undefined, w: number, h: number, bare = "#1c1a18") {
  if (picture && sizeOf(picture)[0]) {
    g.drawImage(picture, -w / 2, -h / 2, w, h);
    return;
  }
  g.fillStyle = bare;
  g.fillRect(-w / 2, -h / 2, w, h);
}

export function wall(g: Pen, t: number, clock: number, media: Media) {
  const { w: W, h: H, upright } = screen;
  const [mx, my] = [W / 2, H / 2];
  g.globalAlpha = 1;
  const room = g.createRadialGradient(mx, my, 0, mx, my, Math.max(W, H) * 0.6);
  room.addColorStop(0, "#24211f");
  room.addColorStop(1, "#0c0b0b");
  g.fillStyle = room;
  g.fillRect(0, 0, W, H);

  const camera = 12 * clamp(t / 3.9) ** 1.25;
  const grow = smooth((t - 3.1) / 1.55);
  const [sway, bob] = [Math.sin(clock * 0.5) * 0.05, Math.cos(clock * 0.37) * 0.03];
  const spread = upright ? [W * 0.52, H * 0.44] : [W * 0.45, H * 0.48];
  const unit = upright ? H * 0.34 : H * 0.5;
  const seen = HUNG.flatMap(([film, z, x, y, height], i) => {
    const d = z - camera;
    if (d < 0.45 || d > 11) return [];
    const k = 2.4 / d;
    const h = height * 1.5 * unit * k;
    const out = k ** 0.72;
    return {
      ...{ film, i, d, h, w: h * 0.8 },
      x: mx + (x - (sway / d) * 3) * (spread[0] ?? 0) * out,
      y: my + (y - (bob / d) * 3) * (spread[1] ?? 0) * out,
    };
  }).sort((a, b) => b.d - a.d);
  // Only the nearest few run: more would cost every phone its smoothness.
  const running = new Set(
    seen
      .filter(({ d, x, y }) => d > 1.2 && d < 5.5 && x > 0 && x < W && y > 0 && y < H)
      .sort((a, b) => b.h - a.h)
      .map(({ film }) => film)
      .filter((film, i, all) => all.indexOf(film) === i)
      .slice(0, 3),
  );
  for (const [film, clip] of Object.entries(media.wall)) {
    if (running.has(film)) clip.play();
    else clip.rest();
  }
  for (const { film, i, d, x, y, w, h } of seen) {
    const q = lot(i);
    const fly = grow * grow;
    const alpha = clamp((11 - d) / 5) * clamp((d - 0.65) / 0.8) * (1 - grow);
    if (alpha <= 0.01) continue;
    g.save();
    g.translate(x + (x - mx) * fly * 0.9, y + fly * H * (0.5 + q * 0.9));
    g.rotate(fly * (q - 0.5) * 0.7);
    g.globalAlpha = alpha * 0.7;
    g.drawImage(shadow(), -w * 0.8, -h * 0.71, w * 1.6, h * 1.52);
    g.globalAlpha = alpha;
    const clip = media.wall[film];
    put(g, clip && (running.has(film) ? clip.now : d > 4.8 ? soft(clip) : clip.still), w, h);
    g.restore();
  }

  // The words stand on a soft dark, which is gone before the film arrives.
  const dark = 1 - clamp((t - 3.25) / 0.5);
  if (dark > 0) {
    g.save();
    g.translate(mx, my);
    g.scale(1, upright ? 0.62 : 0.52);
    const r = W * (upright ? 0.8 : 0.5);
    const veil = g.createRadialGradient(0, 0, 0, 0, 0, r);
    veil.addColorStop(0, `rgba(12,11,11,${0.95 * dark})`);
    veil.addColorStop(0.55, `rgba(12,11,11,${0.84 * dark})`);
    veil.addColorStop(1, "rgba(12,11,11,0)");
    g.fillStyle = veil;
    g.fillRect(-r, -r, r * 2, r * 2);
    g.restore();
  }

  // Light films pass under the page's name and its links.
  const top = g.createLinearGradient(0, 0, 0, 96);
  top.addColorStop(0, `rgba(12,11,11,${0.88 * dark})`);
  top.addColorStop(0.5, `rgba(12,11,11,${0.7 * dark})`);
  top.addColorStop(1, "rgba(12,11,11,0)");
  g.fillStyle = top;
  g.fillRect(0, 0, W, 96);

  // One circle: it ends in the very place the next scene starts from.
  const k = 2.4 / Math.max(2.6, Math.min(6, 14.6 - camera));
  const from = (upright ? H * 0.5 : 0.9 * unit) * k * 0.8;
  const to = (places.open.fh * H * 1080) / 1350;
  const w = from * (to / from) ** grow;
  const m = (w - from) / (to - from || 1);
  const x = lerp(W * (upright ? 0.5 : 0.845) + Math.sin(clock * 0.5) * 6, places.open.fx * W, m);
  const y = lerp(H * (upright ? 0.17 : 0.34), places.open.fy * H, m);
  g.save();
  g.translate(x, y);
  if (grow < 1) {
    g.globalAlpha = 0.8;
    g.drawImage(shadow(), -w * 0.8, -w * 0.8875, w * 1.6, w * 1.9);
    g.globalAlpha = 1;
  }
  media.sun.play();
  put(g, media.sun.now, w, w * 1.25, "#163346");
  if (!media.sun.now) {
    g.fillStyle = "#fd6152";
    g.beginPath();
    g.arc(0, (-210 / 1080) * w, (169 / 1080) * w, 0, 7);
    g.fill();
  }
  g.restore();
  return { words: 1 - clamp((t - 3) / 0.7) };
}
