/** Events that come faster than a read answers must not leave the page behind. */
import { describe, expect, test } from "bun:test";
import { createReader } from "../../../src/renderer/shared/engine/reader.ts";

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Slow reads of a counter: each answers only when the test lets it. */
function slow() {
  let value = 0;
  const shown: unknown[] = [];
  const waiting: (() => void)[] = [];
  const reader = createReader(
    async () => {
      const seen = value;
      await new Promise<void>((resolve) => waiting.push(resolve));
      return seen;
    },
    (answer) => shown.push("data" in answer ? answer.data : answer.error),
  );
  return {
    reader,
    shown,
    waiting,
    event() {
      value += 1;
      reader.ask();
    },
    async answer() {
      waiting.shift()?.();
      await turn();
    },
  };
}

describe("reading while events arrive", () => {
  test("shows each answer, however steadily events come", async () => {
    const source = slow();
    source.reader.ask();
    for (let i = 0; i < 5; i++) {
      // Two events land before each answer: the answer is still used.
      source.event();
      source.event();
      await source.answer();
      expect(source.shown).toHaveLength(i + 1);
    }
  });

  test("reads once more after the newest event, and no more", async () => {
    const source = slow();
    source.reader.ask();
    for (let i = 0; i < 9; i++) source.event();
    expect(source.waiting).toHaveLength(1);
    await source.answer();
    await source.answer();
    expect(source.shown).toEqual([0, 9]);
    expect(source.waiting).toHaveLength(0);
  });

  test("drops an answer that arrives after it was closed", async () => {
    const source = slow();
    source.reader.ask();
    source.event();
    source.reader.close();
    await source.answer();
    source.reader.ask();
    expect(source.shown).toEqual([]);
    expect(source.waiting).toHaveLength(0);
  });
});
