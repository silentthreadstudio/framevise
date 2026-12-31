/**
 * How he looks at the table: where, and how near. It is moved by his hand alone, or by a press that
 * says where it goes. Kept outside React, so that a move draws nothing but the move.
 */
import { useSyncExternalStore } from "react";
import { still } from "../../../shared/ui/move.ts";
import type { Box } from "./places.ts";

export interface View {
  x: number;
  y: number;
  /** Window pixels for one of the table's. */
  z: number;
}

/** What he reads as 100%: one of the table's is one of the window's. */
export const WHOLE = 1;
const NEAR = 4;
const FAR = 0.2;
const GO_MS = 360;
/** What stays free around what is shown whole. */
const EDGE = 32;

export interface Eye {
  now(): View;
  set(view: View): void;
  /** Where the table starts, until he moves it himself. */
  start(view: View): void;
  /** Goes there in a moment, or at once for one who wants no movement. */
  go(view: View): void;
  hear(told: () => void): () => void;
}

export const near = (z: number) => Math.min(Math.max(z, FAR), NEAR);

export function openEye(kept: View | undefined, keep: (view: View) => void): Eye {
  let view = kept ?? { x: 0, y: 0, z: WHOLE };
  let his = kept !== undefined;
  let turn = 0;
  let later: ReturnType<typeof setTimeout> | undefined;
  const told = new Set<() => void>();
  const show = (next: View) => {
    view = next;
    for (const one of told) one();
  };
  const put = (next: View) => {
    his = true;
    show(next);
    clearTimeout(later);
    later = setTimeout(() => keep(view), 250);
  };
  return {
    now: () => view,
    set: (next) => {
      cancelAnimationFrame(turn);
      put(next);
    },
    start: (next) => {
      if (!his) show(next);
    },
    go: (to) => {
      cancelAnimationFrame(turn);
      if (still()) return put(to);
      const from = view;
      const began = performance.now();
      const step = (at: number) => {
        const t = Math.min(1, (at - began) / GO_MS);
        const k = 1 - (1 - t) ** 3;
        const of = (a: number, b: number) => a + (b - a) * k;
        put({ x: of(from.x, to.x), y: of(from.y, to.y), z: of(from.z, to.z) });
        if (t < 1) turn = requestAnimationFrame(step);
      };
      turn = requestAnimationFrame(step);
    },
    hear: (one) => {
      told.add(one);
      return () => told.delete(one);
    },
  };
}

/** What `read` says of the view; a component is drawn again only when that changes. */
export function useEye<T extends number | boolean | string>(eye: Eye, read: (view: View) => T): T {
  const now = () => read(eye.now());
  return useSyncExternalStore(eye.hear, now, now);
}

/** Nearer or farther by `by`, with the point at `px`, `py` of the window's part staying under the hand. */
export function zoomed({ x, y, z }: View, by: number, px: number, py: number): View {
  const to = near(z * by);
  const k = to / z;
  return { x: px - (px - x) * k, y: py - (py - y) * k, z: to };
}

/** The view that shows `box` whole in a part of `w` by `h`, never nearer than `most`. */
export function fit(box: Box, w: number, h: number, most = WHOLE): View {
  const z = near(Math.min(most, (w - 2 * EDGE) / box.w, (h - 2 * EDGE) / box.h));
  return {
    x: (w - box.w * z) / 2 - box.x * z,
    y: Math.max(EDGE, (h - box.h * z) / 2) - box.y * z,
    z,
  };
}

/** Half of what he reads as 100%: from farther the names are left out. */
export const READS = WHOLE / 2;

/**
 * Where the table begins for one who never moved it: at 100%, so that nothing is smaller than it was
 * drawn, in the middle where the window is wider than the table.
 */
export function opening(all: Box, w: number): View {
  return { x: Math.max(0, (w - all.w) / 2 - all.x), y: 0, z: WHOLE };
}

/** Moves `view` just as far as `box` needs to be seen. */
export function into({ x, y, z }: View, box: Box, w: number, h: number): View {
  const by = (from: number, size: number, room: number) => {
    const edge = 24;
    if (from < edge) return edge - from;
    const over = from + size - (room - edge);
    return over > 0 ? -Math.min(over, from - edge) : 0;
  };
  return {
    x: x + by(x + box.x * z, box.w * z, w),
    y: y + by(y + box.y * z, box.h * z, h),
    z,
  };
}

/** The edge of the window's part behind which most of `box` lies; undefined where he sees it. */
export function edgeOf({ x, y, w, h }: Box, view: View, wide: number, high: number) {
  const { z } = view;
  const [left, top] = [view.x + x * z, view.y + y * z];
  const seen = (from: number, size: number, room: number) =>
    Math.max(0, Math.min(from + size, room) - Math.max(from, 0)) / Math.min(size, room);
  const across = seen(left, w * z, wide);
  const down = seen(top, h * z, high);
  if (across * down >= 0.5) return undefined;
  if (across <= down) return left < 0 ? "left" : "right";
  return top < 0 ? "up" : "down";
}

export type Edge = NonNullable<ReturnType<typeof edgeOf>>;

/** Of `boxes` how many are out of sight, and the edge behind which the most of them lie. */
export function mostBeyond(boxes: readonly Box[], view: View, wide: number, high: number) {
  const by = Map.groupBy(boxes, (box) => edgeOf(box, view, wide, high));
  by.delete(undefined);
  const [first] = [...by].sort(([, a], [, b]) => b.length - a.length);
  const all = [...by.values()].reduce((sum, { length }) => sum + length, 0);
  return { edge: first?.[0], there: first?.[1] ?? [], all };
}

/** Never lets all of it slip out of sight. */
export function held({ x, y, z }: View, all: Box, w: number, h: number): View {
  const least = 120;
  const clamp = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high);
  return {
    x: clamp(x, least - (all.x + all.w) * z, w - least - all.x * z),
    y: clamp(y, least - (all.y + all.h) * z, h - least - all.y * z),
    z,
  };
}
