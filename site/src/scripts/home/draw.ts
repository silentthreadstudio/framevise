/** Small things every part of the first page draws with. */
export type Point = [number, number];
export type Pen = CanvasRenderingContext2D;
export type Picture = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement | ImageBitmap;

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (v: number) => {
  const t = clamp(v);
  return t * t * (3 - 2 * t);
};

/** The same numbers in every visit: nothing on the page is left to chance. */
let seed = 7;
export const sow = (n: number) => {
  seed = n;
};
export const chance = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
/** A number from 0 to 1 that belongs to `i`. */
export const lot = (i: number) => ((i * 9301 + 49297) % 233280) / 233280;

export function sheetOf(w: number, h: number): [HTMLCanvasElement, Pen] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  return [canvas, canvas.getContext("2d") as Pen];
}

export function path(g: Pen, points: Point[], close = false) {
  g.beginPath();
  points.forEach(([x, y], i) => {
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
  if (close) g.closePath();
}

export function poly(g: Pen, points: Point[], fill?: string, line?: string, width = 3) {
  path(g, points, true);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  if (line) {
    g.strokeStyle = line;
    g.lineWidth = width;
    g.stroke();
  }
}

interface Letters {
  weight?: number;
  mono?: boolean;
  align?: CanvasTextAlign;
  base?: CanvasTextBaseline;
}
export function write(
  g: Pen,
  words: string,
  x: number,
  y: number,
  size: number,
  colour: string,
  { weight = 500, mono = false, align = "left", base = "alphabetic" }: Letters = {},
) {
  g.font = `${weight} ${size}px ${mono ? "'Geist Mono'" : "Geist"}`;
  g.fillStyle = colour;
  g.textAlign = align;
  g.textBaseline = base;
  g.fillText(words, x, y);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
}

export const sizeOf = (p: Picture): [number, number] =>
  p instanceof HTMLVideoElement ? [p.videoWidth, p.videoHeight] : [p.width, p.height];

/** Fills a place with a picture, or with one part of it, and squeezes nothing. */
export function cover(
  g: Pen,
  picture: Picture,
  x: number,
  y: number,
  w: number,
  h: number,
  part?: [number, number, number, number],
) {
  const [pw, ph] = sizeOf(picture);
  const [sx, sy, sw, sh] = part ?? [0, 0, pw, ph];
  if (!sw || !sh) return;
  const k = Math.max(w / sw, h / sh);
  g.drawImage(picture, sx + (sw - w / k) / 2, sy + (sh - h / k) / 2, w / k, h / k, x, y, w, h);
}

const CORNERS = [3, 6, 12, 24, 48, 96];
/** How far the edge of a shape with `n` corners is at the angle `q`; `n` may lie between two shapes. */
export function edge(q: number, n: number): number {
  const of = (k: number) => {
    if (k >= 90) return 1;
    const step = (2 * Math.PI) / k;
    const u = (((q % step) + step) % step) - step / 2;
    return (Math.cos(step / 2) / Math.cos(u)) * (1 + (0.95 / (k * k)) * 3.2);
  };
  if (n >= 96) return 1;
  let i = 0;
  while (i < 4 && n > (CORNERS[i + 1] ?? 96)) i += 1;
  const a = CORNERS[i] ?? 3;
  const b = CORNERS[i + 1] ?? 96;
  return lerp(of(a), of(b), clamp((n - a) / (b - a)));
}

export function shape(g: Pen, x: number, y: number, r: number, n: number, turn = 0, squash = 1) {
  g.beginPath();
  for (let i = 0; i <= 144; i += 1) {
    const q = (i / 144) * 6.283185;
    const far = r * edge(q, n);
    const a = q + turn - Math.PI / 2;
    const px = x + (Math.cos(a) * far) / Math.sqrt(squash);
    const py = y + Math.sin(a) * far * squash;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.closePath();
}

/** A loose line, drawn twice, as a hand does it. */
export function pencil(g: Pen, points: Point[], width = 3, colour = "#3f3a31") {
  for (let k = 0; k < 2; k += 1) {
    g.strokeStyle = k ? "rgba(95,135,190,.55)" : colour;
    g.lineWidth = k ? width * 0.6 : width;
    g.beginPath();
    points.forEach(([x, y], i) => {
      const j = Math.sin(i * 12.9898 + k * 4.1 + x * 0.07) * 3.2;
      const q = Math.cos(i * 78.233 + k * 2.7 + y * 0.05) * 3.2;
      if (i) g.lineTo(x + j, y + q);
      else g.moveTo(x + j, y + q);
    });
    g.stroke();
  }
}

export const ring = (x: number, y: number, r: number, n = 34): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const t = (6.6 * i) / n;
    return [x + Math.cos(t) * r * (1 + 0.02 * Math.sin(t * 3)), y + Math.sin(t) * r];
  });
