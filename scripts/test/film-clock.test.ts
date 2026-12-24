/**
 * The app may not import the engine, so it writes the engine's frame rounding a second time
 * (`scenesOf`). This holds the two together over odd scene lengths.
 *
 * Both are loaded by path when the test runs: this folder's TypeScript project takes no other
 * package's sources, so what they answer is written out here.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

const PACKAGES = join(import.meta.dirname, "../../packages");
const { scenesOf } = (await import(
  join(PACKAGES, "desktop/src/renderer/features/screening/scenes.ts")
)) as { scenesOf(text: string, fps: number): { from: number; dur: number }[] };
const { beatSpans } = (await import(join(PACKAGES, "engine/src/media/assemble.ts"))) as {
  beatSpans(beats: { dur: number }[], fps: number): { from: number; count: number }[];
};

/** Lengths that fall between frames, on halves of a frame and on sums floats cannot hold. */
const LENGTHS = [0.01, 0.1, 0.2, 0.35, 1 / 3, 1.45, 1.73, 1.98, 2.02, 2.21, 3.45, 3.52, 4, 7.0125];

/** Every run of three of them, so each starts both on and off a frame. */
const films = LENGTHS.flatMap((a) => LENGTHS.flatMap((b) => LENGTHS.map((c) => [a, b, c])));

test.each([24, 25, 30, 60])("the room's scenes are the engine's frames at %i fps", (fps) => {
  const wrong: string[] = [];
  for (const lengths of films) {
    const beats = lengths.map((dur, i) => ({ id: `b${i}`, dur }));
    const spans = beatSpans(beats, fps);
    const scenes = scenesOf(JSON.stringify({ beats }), fps);
    const engine = spans.map(({ from, count }) => [from, count]);
    const room = scenes.map((s) => [Math.round(s.from * fps), Math.round(s.dur * fps)]);
    if (JSON.stringify(engine) !== JSON.stringify(room)) wrong.push(lengths.join(" + "));
  }
  expect(wrong).toEqual([]);
});
