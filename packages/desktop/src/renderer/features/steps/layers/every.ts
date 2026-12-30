/** Which frames of a clip stand there: one of each scene, one of each second, or all. */
import type { Scene } from "../../../shared/player/scenes.ts";

export type Every = "scenes" | "seconds" | "all";

export const EVERY: Record<Every, string> = { scenes: "Scenes", seconds: "Seconds", all: "All" };

export interface Clip {
  frames: number;
  rate: number;
  scenes?: readonly Scene[] | undefined;
}

/** Their frames, from the first to the last; none where all stand there. */
export function stopsOf(every: Every, { frames, rate, scenes = [] }: Clip): number[] | undefined {
  if (every === "all") return undefined;
  const last = Math.max(0, frames - 1);
  const all =
    every === "scenes"
      ? scenes
          .filter(({ name, from }) => name.trim() && from * rate < frames)
          // A scene is told by its middle: it often begins in the one before.
          .map(({ from, dur }) => Math.min(last, Math.floor((from + dur / 2) * rate)))
      : Array.from({ length: Math.ceil(frames / rate - 1e-6) }, (_, second) =>
          Math.min(last, Math.ceil(second * rate - 1e-6)),
        );
  return [...new Set(all)].sort((a, b) => a - b);
}

/** Those worth choosing: with one card alone there is nothing to go through. */
export const choicesOf = (clip: Clip): Every[] =>
  (["scenes", "seconds", "all"] as const).filter(
    (every) => every === "all" || (stopsOf(every, clip)?.length ?? 0) > 1,
  );

/** The card next to where he is. */
export function nextStop(stops: readonly number[], frame: number, by: -1 | 1): number | undefined {
  return by > 0 ? stops.find((one) => one > frame) : stops.findLast((one) => one < frame);
}

/** The card that stands for a frame: the scene it is in, else the nearest. */
export function stopAt(
  stops: readonly number[],
  frame: number,
  clip?: { rate: number; scenes?: readonly Scene[] | undefined },
): number {
  if (clip?.scenes) {
    const within = clip.scenes.find(
      ({ from, dur }) =>
        frame >= from * clip.rate - 1e-6 && frame < (from + dur) * clip.rate - 1e-6,
    );
    const own =
      within &&
      stops.find(
        (one) => one >= within.from * clip.rate - 1 && one < (within.from + within.dur) * clip.rate,
      );
    if (own !== undefined) return own;
  }
  return stops.reduce(
    (best, one) => (Math.abs(one - frame) < Math.abs(best - frame) ? one : best),
    stops[0] ?? frame,
  );
}

/** Where a frame lies among the cards, counted from 0; between two of them it is no whole number. */
export function placeAmong(stops: readonly number[], frame: number): number {
  const after = stops.findIndex((one) => one > frame);
  if (after < 0) return Math.max(0, stops.length - 1);
  if (after === 0) return 0;
  const [a, b] = [stops[after - 1] as number, stops[after] as number];
  return after - 1 + (frame - a) / (b - a);
}
