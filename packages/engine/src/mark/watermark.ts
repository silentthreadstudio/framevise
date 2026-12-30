/**
 * The three watermarks: `moving`, a box whose dot is a handle that pulls it open over the name and
 * lets it go again; `name`, the mark and the name on a dark shape; `mark`, the mark alone. Sizes are
 * in units: 1/1080 of the film's short side, larger in a wide film (`places.ts`).
 */
import type { WatermarkDesign } from "@framevise/spec";
import type { Edges, Kit } from "./kit.ts";
import type { Pen } from "./pen.ts";

/** The room each takes, in units. */
export const SIZES: Record<WatermarkDesign, { w: number; h: number }> = {
  mark: { w: 60, h: 53 },
  name: { w: 330, h: 78 },
  moving: { w: 300, h: 86 },
};

/** What is shown from a second on. The still ones know no `open`. */
export type Shape = "none" | "mark" | "open";
export type Plan = readonly (readonly [second: number, shape: Shape])[];

/** How long a change of shape is in movement, with the dot's last beat, in seconds. */
export const CHANGE_SECONDS = 0.85;

export interface Watermark {
  design: WatermarkDesign;
  /** Where its room begins, in pixels, and how many pixels a unit has. */
  x: number;
  y: number;
  unit: number;
  /** It stands in a corner on the right, or below, and opens away from it. */
  right: boolean;
  low: boolean;
  /** Dark, for a bright film. */
  ink: boolean;
  plan: Plan;
}

export function watermark(
  kit: Kit,
  sizes: typeof SIZES,
): (pen: Pen, one: Watermark, t: number) => void {
  const { colours, clamp, mix, glide } = kit;
  /** The mark is drawn in a box of 64, of which 49 are seen in its 53 units. */
  const MARK = 53 / 49;
  const MOVE = 0.46;

  interface Line {
    /** How strong the edge round the line is, which shows it on any picture. */
    edge?: number;
    ink?: number;
    thick?: number;
    open?: number;
    dot?: number;
  }
  const box = (pen: Pen, edges: Edges, s: number, look: Line = {}) => {
    const { edge = 0, ink = 0, thick = 8, open = 1, dot = 1 } = look;
    const { left, top, right, bottom } = edges;
    const [w, h] = [right - left, bottom - top];
    const radius = Math.min(4.5 * s, w / 2, h / 2);
    const gap = Math.max(0, Math.min(13 * s * open, w - radius, h - radius));
    const line = kit.boxLine(edges, radius, gap);
    if (edge > 0) {
      pen.save();
      pen.globalAlpha *= edge;
      pen.strokeStyle = pen.fillStyle = kit.blend(colours.deck, colours.paper, ink);
      pen.lineCap = "square";
      pen.lineWidth = (thick + 3.6) * s;
      pen.stroke(line);
      kit.dot(pen, right, bottom, (9 * dot + 1.8) * s);
      pen.restore();
    }
    pen.strokeStyle = kit.blend(colours.text, colours.ink, ink);
    pen.lineWidth = thick * s;
    pen.lineCap = "butt";
    if (w > 0.5 && h > 0.5) pen.stroke(line);
    pen.fillStyle = kit.blend(colours.coral, colours.inkCoral, ink);
    kit.dot(pen, right, bottom, 9 * s * dot);
  };
  /** The mark's own box, from its left edge and the edge above it. */
  const small = (x: number, y: number, s: number): Edges => ({
    ...{ left: x + 4 * s, top: y + 4 * s, right: x + 47 * s, bottom: y + 40 * s },
  });

  /** The change under way at a second: from which shape to which, and how much of it is over. */
  const change = (plan: Plan, t: number) => {
    let from: Shape = "none";
    let to: Shape = "none";
    let since = -9;
    for (const [second, shape] of plan) {
      if (t < second) break;
      [from, to, since] = [to, shape, second];
    }
    return { from, to, since: t - since };
  };

  const moving = (pen: Pen, { x, y, unit, right, low, ink, plan }: Watermark, t: number) => {
    const { from, to, since } = change(plan, t);
    if (from === "none" && to === "none") return;
    const s = MARK * unit;
    const { w: wide, h: high } = sizes.moving;
    const room = {
      ...{ left: x + 4 * s, top: y + 4 * s },
      ...{ right: x + (wide - 9) * unit, bottom: y + (high - 10) * unit },
    };
    const whole = { w: room.right - room.left, h: room.bottom - room.top };
    const shapes = {
      none: { w: 0, h: 0 },
      mark: { w: 43 * s, h: 36 * s },
      open: whole,
    };
    const k = since / MOVE;
    const w = mix(shapes[from].w, shapes[to].w, glide(k * 1.05));
    const height = to === "open" ? k * 1.35 : (k - 0.18) * 1.25;
    const h = mix(shapes[from].h, shapes[to].h, glide(height));
    const left = right ? room.right - w : room.left;
    const top = low ? room.bottom - h : room.top;
    const edges = { left, top, right: left + w, bottom: top + h };
    const opened = clamp((w - shapes.mark.w) / (whole.w - shapes.mark.w));
    if (w > 1 && h > 1) {
      pen.save();
      pen.beginPath();
      pen.roundRect(left, top, w, h, 4.5 * s);
      pen.clip();
      pen.fillStyle = colours.deck;
      pen.globalAlpha = 0.8 * opened;
      pen.fillRect(left, top, w, h);
      pen.globalAlpha = 1;
      const f = 30 * unit;
      pen.fillStyle = colours.text;
      const start = room.left + (whole.w - kit.nameWidth(f)) / 2 - unit;
      kit.name(pen, start, (room.top + room.bottom + f) / 2 - unit, f);
      pen.restore();
    }
    // The dot gives a beat once the hand lets go of it.
    const after = since - MOVE * 0.9;
    const beat = after > 0 && after < 0.26 ? 1 + 0.22 * Math.sin((after / 0.26) * Math.PI) : 1;
    const comes = from === "none" ? glide(k * 6) : 1;
    const goes = to === "none" ? glide((k - 0.75) / 0.3) : 0;
    let open = 1;
    if (from === "none") open = glide((k - 0.8) / 0.4);
    else if (to === "none") open = 1 - glide(k * 2);
    const dark = ink ? 1 - clamp(opened * 2.2) : 0;
    const thick = mix(8, 5.6, opened);
    box(pen, edges, s, { edge: 0.55, thick, ink: dark, open, dot: comes * (1 - goes) * beat });
  };

  const still = (pen: Pen, one: Watermark, t: number) => {
    const { x, y, unit } = one;
    const { from, to, since } = change(one.plan, t);
    if (from === "none" && to === "none") return;
    pen.save();
    if (to === "none") pen.globalAlpha = 1 - glide(since / MOVE);
    else if (from === "none") pen.globalAlpha = glide(since / MOVE);
    if (one.design === "mark") {
      const s = MARK * unit;
      box(pen, small(x, y, s), s, { edge: 0.55, ink: one.ink ? 1 : 0 });
    } else {
      const { w, h } = { w: sizes.name.w * unit, h: sizes.name.h * unit };
      const alpha = pen.globalAlpha;
      pen.globalAlpha = alpha * 0.8;
      pen.fillStyle = colours.deck;
      pen.beginPath();
      pen.roundRect(x, y, w, h, 16 * unit);
      pen.fill();
      pen.globalAlpha = alpha;
      const f = 32 * unit;
      const s = f / 44;
      const mark = 56 * s + f * 0.36;
      const start = x + (w - mark - kit.nameWidth(f)) / 2;
      const base = y + (h + f) / 2 - unit;
      box(pen, small(start, base - 44 * s, s), s);
      pen.fillStyle = colours.text;
      kit.name(pen, start + mark, base, f);
    }
    pen.restore();
  };

  return (pen, one, t) => (one.design === "moving" ? moving : still)(pen, one, t);
}
