import assert from "node:assert/strict";
import { describe } from "node:test";
import { textLines } from "../../src/checks/floors.ts";
import { test } from "../helpers/deadline.ts";

const W = 480;
const H = 270;

/**
 * Block letters as wide as proportional ones (0.8 of their height), as rectangles in eighths of the
 * height: `[x, y, w, h]`. None stands tall enough to read as a capital by its aspect alone.
 */
const SHAPES: Record<string, [number, number, number, number][]> = {
  // Capitals with a shape of their own.
  H: [
    [0, 0, 1.2, 8],
    [5.2, 0, 1.2, 8],
    [0, 3.5, 6.4, 1],
  ],
  T: [
    [0, 0, 6.4, 1.2],
    [2.6, 0, 1.2, 8],
  ],
  E: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [0, 3.4, 5, 1.2],
    [0, 6.8, 6, 1.2],
  ],
  F: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
    [0, 3.4, 5, 1.2],
  ],
  L: [
    [0, 0, 1.2, 8],
    [0, 6.8, 6, 1.2],
  ],
  D: [
    [0, 0, 1.2, 8],
    [0, 0, 6.4, 1.2],
    [0, 6.8, 6.4, 1.2],
    [5.2, 0, 1.2, 8],
  ],
  A: [
    [2.4, 0, 1.6, 2],
    [1.6, 2, 1.2, 2],
    [3.6, 2, 1.2, 2],
    [0.8, 4, 1.2, 2],
    [4.4, 4, 1.2, 2],
    [0, 6, 1.2, 2],
    [5.2, 6, 1.2, 2],
    [1.6, 5, 3.2, 1],
  ],
  // A round capital, a little over and under the cap.
  O: [
    [1.2, -0.25, 4, 1.2],
    [1.2, 7.05, 4, 1.2],
    [0, 0.95, 1.2, 6.1],
    [5.2, 0.95, 1.2, 6.1],
  ],
  // Lowercase (and what draws like it).
  n: [
    [0, 0, 1.2, 8],
    [0, 0, 5.6, 1.2],
    [5.2, 1, 1.2, 7],
  ],
  u: [
    [0, 0, 1.2, 7],
    [0.6, 6.8, 5.8, 1.2],
    [5.2, 0, 1.2, 8],
  ],
  r: [
    [0, 0, 1.2, 8],
    [0, 0, 6, 1.2],
  ],
  z: [
    [0, 0, 6, 1.2],
    [4, 1.2, 1.4, 2],
    [2.6, 3.2, 1.4, 1.8],
    [1.2, 5, 1.4, 1.8],
    [0, 6.8, 6, 1.2],
  ],
  o: [
    [1.2, 0, 4, 1.2],
    [1.2, 6.8, 4, 1.2],
    [0, 1, 1.2, 6],
    [5.2, 1, 1.2, 6],
  ],
};

/** The lines of a word of block letters `h` tall, dark on light. */
function word(letters: string, h: number) {
  const rgb = new Uint8Array(W * H * 3).fill(230);
  const unit = h / 8;
  let at = 20;
  for (const letter of letters) {
    for (const [x, y, w, tall] of SHAPES[letter] ?? []) {
      for (let yy = Math.round(100 + y * unit); yy < Math.round(100 + (y + tall) * unit); yy++)
        rgb.fill(
          30,
          3 * (yy * W + at + Math.round(x * unit)),
          3 * (yy * W + at + Math.round((x + w) * unit)),
        );
    }
    at += Math.round(h * 0.8) + Math.round(h / 4);
  }
  return textLines(rgb, W, H);
}

describe("capitals of one height", () => {
  for (const letter of ["H", "T", "E", "F", "L", "D", "A"])
    test(`an ${letter} on the line makes it capitals`, () => {
      const lines = word(`oo${letter}oo`, 32);
      assert.deepEqual(
        lines.map((l) => [l.glyphs, l.capPx]),
        [[5, 32]],
      );
    });

  test("a line under the floor measures under it, one over it over it", () => {
    assert.equal(word("HEHE", 36)[0]?.capPx, 36);
    assert.equal(word("HEHE", 44)[0]?.capPx, 44);
  });

  test("round capitals standing over the cap do not lift the measure", () => {
    assert.equal(word("HOH", 32)[0]?.capPx, 32);
  });

  test("lowercase shapes keep their range of caps", () => {
    for (const letters of ["nnnn", "uuuu", "rrrr", "zzzz", "oooo", "nuroz"]) {
      const [line] = word(letters, 32);
      assert.deepEqual([line?.capPx, line?.xPx], [undefined, 32], letters);
    }
  });

  test("shapes too small to trust stay lowercase, which is under the floor either way", () => {
    const [line] = word("HHHH", 20);
    assert.deepEqual([line?.capPx, line?.capRange], [undefined, [25, 32]]);
  });
});
