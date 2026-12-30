/**
 * What both drawings are made with. `drawingKit`, `watermark` and `outro` are sent to the page as
 * their own source (`page.ts`), so each uses only what is inside it and what it is given.
 */
import type { Brand } from "./brand.ts";
import type { Outline, Page, Pen } from "./pen.ts";

export interface Edges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Kit = ReturnType<typeof drawingKit>;

export function drawingKit({ colours, letters, tagline, name }: Brand) {
  const { Path2D } = globalThis as unknown as Page;
  const clamp = (v: number, from = 0, to = 1) => Math.min(to, Math.max(from, v));
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  /** Begins and ends at rest. */
  const glide = (x: number) => x * x * x * (x * (x * 6 - 15) + 10);
  /** How far a movement is that goes from one second to another. */
  const during = (t: number, from: number, to: number, ease = glide) =>
    ease(clamp((t - from) / (to - from)));
  const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const blend = (from: string, to: string, k: number) => {
    const end = channels(to);
    return `rgb(${channels(from).map((v, i) => Math.round(mix(v, end[i] as number, k)))})`;
  };
  const glyphs = letters.map(({ outline }) => new Path2D(outline));
  const line = new Path2D(tagline);

  return {
    ...{ colours, clamp, mix, during, blend },
    glide: (x: number) => glide(clamp(x)),
    /** How wide the name is where its f is `height` high. */
    nameWidth: (height: number) => (height / name.height) * name.width,
    /** Where each letter begins, from the name's left edge, as a share of the f's height. */
    letterStarts: letters.map(({ from }) => (from - name.left) / name.height),
    /** The name with its left edge at `x`; `shift` moves each letter sideways. */
    name(pen: Pen, x: number, base: number, height: number, shift = (_letter: number) => 0) {
      const k = height / name.height;
      for (const [i, glyph] of glyphs.entries()) {
        pen.save();
        pen.translate(x - name.left * k + shift(i), base - name.base * k);
        pen.scale(k, k);
        pen.fill(glyph);
        pen.restore();
      }
    },
    tagline(pen: Pen, x: number, base: number, height: number) {
      pen.fillStyle = colours.quiet;
      pen.save();
      pen.translate(x, base);
      pen.scale(height / name.height, height / name.height);
      pen.fill(line);
      // As much heavier as a Mac draws small letters.
      pen.strokeStyle = colours.quiet;
      pen.lineWidth = 0.28;
      pen.stroke(line);
      pen.restore();
    },
    /** The line of the box, open at its lower right corner, where the dot is. */
    boxLine({ left, top, right, bottom }: Edges, radius: number, open: number): Outline {
      const path = new Path2D();
      path.moveTo(right, bottom - open);
      path.lineTo(right, top + radius);
      path.arcTo(right, top, right - radius, top, radius);
      path.lineTo(left + radius, top);
      path.arcTo(left, top, left, top + radius, radius);
      path.lineTo(left, bottom - radius);
      path.arcTo(left, bottom, left + radius, bottom, radius);
      path.lineTo(right - open, bottom);
      return path;
    },
    dot(pen: Pen, x: number, y: number, radius: number) {
      pen.beginPath();
      pen.arc(x, y, Math.max(0, radius), 0, 7);
      pen.fill();
    },
  };
}
