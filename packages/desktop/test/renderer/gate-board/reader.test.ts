/** Events that come faster than a read answers must not leave the page behind. */
import { describe, expect, test } from "bun:test";
import { oneAtATime } from "../../../src/renderer/shared/engine/reader.ts";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Slow reads of a counter: each answers only when the test lets it. */
function slow() {
  let value = 0;
  const shown: number[] = [];
  const waiting: (() => void)[] = [];
  const read = async () => {
    const seen = value;
    await new Promise<void>((resolve) => waiting.push(resolve));
    shown.push(seen);
  };
  return {
    shown,
    waiting,
    read,
    change: () => ++value,
    async answer() {
      waiting.shift()?.();
      await turn();
    },
  };
}

describe("reading while events arrive", () => {
  test("shows each answer, however steadily events come", async () => {
    const source = slow();
    const ask = oneAtATime();
    ask(source.read);
    for (let i = 0; i < 5; i++) {
      // Two events land before each answer: the answer is still used.
      source.change();
      ask(source.read);
      source.change();
      ask(source.read);
      await source.answer();
      expect(source.shown).toHaveLength(i + 1);
    }
  });

  test("reads once more after the newest event, and no more", async () => {
    const source = slow();
    const ask = oneAtATime();
    ask(source.read);
    for (let i = 0; i < 9; i++) {
      source.change();
      ask(source.read);
    }
    expect(source.waiting).toHaveLength(1);
    await source.answer();
    await source.answer();
    expect(source.shown).toEqual([0, 9]);
    expect(source.waiting).toHaveLength(0);
  });
});
