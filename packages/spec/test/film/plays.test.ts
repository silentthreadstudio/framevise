/** What a beat plays of the film's sources: the new list and the old voice slice read as one. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { beatPlays } from "../../src/index.ts";

describe("what a beat plays", () => {
  const slice = { slice: [1, 3] as [number, number], at: 0.5 };
  const screen = { source: "screen", segments: [{ from: 0, to: 2, at: 0, rate: 2 }] };
  const voice = { source: "voice", segments: [{ from: 1, to: 3, at: 0.5 }] };

  test("an old voice slice reads as one entry of the source voice", () => {
    assert.deepEqual(beatPlays({ voice: slice }), [voice]);
  });

  test("the slice comes before the entries listed, and neither is needed", () => {
    assert.deepEqual(beatPlays({ voice: slice, plays: [screen] }), [voice, screen]);
    assert.deepEqual(beatPlays({ plays: [screen] }), [screen]);
    assert.deepEqual(beatPlays({}), []);
  });
});
