/** The time line: the film's scenes, its sound and the notes on it, wide enough to read. */
import { clamp, type Pen, write } from "./draw.ts";
import { LENGTH, type Media } from "./media.ts";
import { places, S, screen } from "./state.ts";

const SCENES: [number, number, string][] = [
  [0, 4, "the sentence"],
  [4, 10, "a wheel"],
  [10, 17, "a sun"],
  [17, 19, "birds"],
  [19, 24, "an eye"],
  [24, 41, "corners, 3 to 96"],
  [41, 49, "the fall"],
  [49, LENGTH, "the sentence"],
];
const NOTES: [number, string][] = [
  [19.2, "1"],
  [25, "2"],
  [42, "3"],
];
const LANES: [string, number][] = [
  ["Scenes", 1.5],
  ["Voice", 0.82],
  ["Music", 0.98],
  ["Effects", 0.98],
  ["Notes", 0.82],
];

/** The film has one mixed sound: what holds on is its music, what jumps out are its effects. */
export function split(loudness: number[]) {
  const music = loudness.map((p, i) => {
    const low = Math.min(...loudness.slice(Math.max(0, i - 9), i + 10));
    return low * 0.55 + p * 0.45 * (p - low < 0.12 ? 1 : 0.35);
  });
  return { music, effects: loudness.map((p, i) => clamp((p - (music[i] ?? 0)) * 1.9)) };
}
export type Lanes = ReturnType<typeof split>;

export function where() {
  const left = screen.upright ? 66 : 104;
  const right = screen.w - (screen.upright ? 8 : 28);
  const [from = 0, to = 1] = places.bench;
  const [top, bottom] = [screen.h * from, screen.h * to];
  const x = (second: number) => left + ((right - left) * second) / LENGTH;
  return { left, right, top, bottom, x };
}

export function bench(g: Pen, media: Media, { music, effects }: Lanes) {
  if (S.bench <= 0.001) return;
  const { left, right, top, bottom, x: at } = where();
  const { upright } = screen;
  const now = S.play * LENGTH;
  const unit = (bottom - top - 22) / 5.1;
  const [small, size] = upright ? [12, 13] : [18, 18];
  g.save();
  g.globalAlpha = S.bench;
  g.translate(0, (1 - S.bench) * screen.h * 0.2);
  g.fillStyle = "#201f1c";
  g.fillRect(0, top, screen.w, bottom - top);
  g.fillStyle = "rgba(255,250,240,.09)";
  g.fillRect(0, top, screen.w, 1);
  for (let s = 0; s < LENGTH; s += upright ? 16 : 8) {
    g.fillStyle = "#45413b";
    g.fillRect(at(s), top + 3, 1, 24);
    write(g, `0:${String(s).padStart(2, "0")}`, at(s) + 6, top + 21, small, "#b4aea4", {
      mono: true,
    });
  }
  const lane: Record<string, [number, number]> = {};
  let y = top + 28;
  for (const [name, share] of LANES) {
    const h = unit * share;
    lane[name] = [y, h];
    g.fillStyle = "#0c0b0b";
    g.fillRect(left, y, right - left, h - 1);
    const colour = name === "Notes" ? "#f0c33c" : "#b4aea4";
    write(g, name, upright ? 8 : 18, y + h / 2, size, colour, { weight: 600, base: "middle" });
    y += h;
  }
  const [sy, sh] = lane.Scenes ?? [0, 0];
  const label = upright ? 15 : 28;
  for (const [from, to, name] of SCENES) {
    const x = at(from) + 1.5;
    const w = at(to) - at(from) - 3;
    const on = now >= from && now < to;
    g.save();
    g.beginPath();
    g.roundRect(x, sy + 3, w, sh - 7, 4);
    g.clip();
    g.fillStyle = "#2a2825";
    g.fillRect(x, sy + 3, w, sh - 7);
    const ih = sh - 7 - label;
    const iw = ih * 0.8;
    const count = Math.max(1, Math.ceil(w / iw));
    for (let k = 0; k < count; k += 1) {
      media.scene(g, from + ((to - from) * (k + 0.5)) / count, x + k * iw, sy + 3, iw, ih);
    }
    if (g.measureText(name).width < w || on) {
      const style = { weight: on ? 600 : 500 };
      write(g, name, x + 6, sy + 3 + ih + label * 0.72, small, on ? "#ece8e1" : "#b4aea4", style);
    }
    g.restore();
    if (on) {
      g.strokeStyle = "#ece8e1";
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(x, sy + 3, w, sh - 7, 4);
      g.stroke();
    }
  }
  const step = upright ? 3 : 5;
  const bars = Math.floor((right - left) / step);
  for (const [name, sound] of [
    ["Music", music],
    ["Effects", effects],
  ] as const) {
    const [ly, lh] = lane[name] ?? [0, 0];
    for (let i = 0; i < bars; i += 1) {
      const q = i / bars;
      const h = Math.max(1.5, (sound[Math.floor(q * (sound.length - 1))] ?? 0) * (lh - 8));
      g.fillStyle = q * LENGTH < now ? "#ece8e1" : "#8b857b";
      g.fillRect(left + i * step, ly + lh / 2 - h / 2, step * 0.6, h);
    }
  }
  const [vy, vh] = lane.Voice ?? [0, 0];
  g.strokeStyle = "#45413b";
  g.setLineDash([2, 4]);
  g.beginPath();
  g.moveTo(left, vy + vh / 2);
  g.lineTo(right, vy + vh / 2);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = "#0c0b0b";
  g.fillRect(left + 10, vy + vh / 2 - 11, upright ? 176 : 254, 22);
  const silent = "no voice in this film";
  write(g, silent, left + 18, vy + vh / 2, small, "#9f998f", { mono: true, base: "middle" });
  const [ny, nh] = lane.Notes ?? [0, 0];
  NOTES.forEach(([second, name], i) => {
    const c = clamp((S.bench - 0.5) * 2 - i * 0.15);
    if (c <= 0) return;
    const [x, py] = [at(second), ny + nh / 2 - (1 - c) * 60];
    g.save();
    g.globalAlpha = S.bench * c;
    g.fillStyle = "#f0c33c";
    g.beginPath();
    g.roundRect(x - 11, py - 10, 22, 20, 4);
    g.fill();
    write(g, name, x, py, 12, "#1f1804", { mono: true, align: "center", base: "middle" });
    g.restore();
  });
  const head = at(now);
  g.fillStyle = "#fff";
  g.fillRect(head - 0.75, top, 1.5, bottom - top);
  g.beginPath();
  g.moveTo(head - 7, top);
  g.lineTo(head + 7, top);
  g.lineTo(head, top + 11);
  g.fill();
  g.restore();
}
