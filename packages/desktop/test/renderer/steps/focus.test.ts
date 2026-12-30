import { describe, expect, test } from "bun:test";
import { focusAt, onScreen } from "../../../src/renderer/shared/ui/focus.ts";

/** A tall 9:16 picture of one grey, with a checked patch over the rows `from` to `to`. */
function tall(from: number, to: number) {
  const greys = new Uint8Array(9 * 16).fill(40);
  for (let y = from; y < to; y++) {
    for (let x = 2; x < 7; x++) greys[y * 9 + x] = (x + y) % 2 ? 220 : 40;
  }
  return focusAt(greys, 9, 16, 2);
}

describe("where a strip picture is cut", () => {
  test("a tall picture is cut where most is going on", () => {
    expect(tall(0, 3)?.y).toBeLessThan(15);
    expect(tall(13, 16)?.y).toBeGreaterThan(85);
    const middle = tall(7, 9)?.y ?? 0;
    expect(middle).toBeGreaterThan(35);
    expect(middle).toBeLessThan(65);
  });

  test("a picture of one colour shows nothing", () => {
    expect(focusAt(new Uint8Array(9 * 16).fill(40), 9, 16, 2)).toBeUndefined();
  });

  test("a sheet on a screen colour is raw material, a picture with some pink is not", () => {
    const sheet = (colour: number[], share: number) =>
      Array.from({ length: 100 }, (_, i) =>
        i < share * 100 ? [...colour, 255] : [i, 90, 120, 255],
      ).flat();
    expect(onScreen(sheet([255, 0, 255], 0.5))).toBe(true);
    expect(onScreen(sheet([0, 255, 0], 0.3))).toBe(true);
    expect(onScreen(sheet([0, 0, 255], 0.3))).toBe(true);
    expect(onScreen(sheet([255, 0, 255], 0.1))).toBe(false);
    // A night sky and a dark red wall are colours of a film.
    expect(onScreen(sheet([40, 64, 107], 0.9))).toBe(false);
    expect(onScreen(sheet([110, 24, 36], 0.9))).toBe(false);
  });
});
