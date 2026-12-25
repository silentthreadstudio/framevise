/** `critique/rounds/<place>/<n>.json`, a round of polishing. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { POLISH_PARTS, PolishRound } from "../../src/index.ts";

const score = { part: "transitions", score: 5, at: 12, why: "nothing lives through the cut" };
const weak = {
  id: "door-to-street",
  scenes: ["door", "street"],
  from: 11.5,
  to: 13,
  part: "transitions",
  why: "nothing lives through the cut",
};
const first = { round: 0, by: "viewer", scores: [score], weakest: [weak] };
const later = {
  ...first,
  round: 1,
  by: "maker",
  beside: "a film of a clock",
  scores: [{ ...score, beside: 7 }],
  redone: [{ id: weak.id, change: "the light stays", kept: "old", why: "it was calmer" }],
  stop: "no gain",
  cause: { step: "script", why: "the cut sits in the wrong place" },
};
const fails = (value: unknown) => PolishRound.safeParse(value).success === false;

describe("PolishRound", () => {
  test("takes a first round, with or without its empty fields, and a later one", () => {
    assert.deepEqual(PolishRound.parse(first), first);
    const whole = { ...first, beside: null, redone: [], stop: null, cause: null };
    assert.deepEqual(PolishRound.parse(whole), whole);
    assert.deepEqual(PolishRound.parse(later), later);
  });

  test("takes the owner's words with no step", () => {
    assert.ok(!fails({ ...later, stop: "asked", cause: { why: "show me now" } }));
  });

  test("refuses a missing, unknown or unusable field", () => {
    assert.ok(fails({ ...first, weakest: undefined }));
    assert.ok(fails({ ...first, verdict: "good" }));
    assert.ok(fails({ ...first, by: "owner" }));
    assert.ok(fails({ ...first, stop: "done" }));
    for (const value of [0, 11, 7.5])
      assert.ok(fails({ ...first, scores: [{ ...score, score: value }] }));
    assert.ok(fails({ ...first, scores: [{ ...score, part: "motion" }] }));
    assert.ok(fails({ ...first, scores: [{ ...score, at: undefined }] }));
    for (const scenes of [[], ["a", "b", "c"]])
      assert.ok(fails({ ...first, weakest: [{ ...weak, scenes }] }));
    assert.ok(fails({ ...later, redone: [{ ...later.redone[0], kept: "both" }] }));
    assert.ok(fails({ ...later, cause: { step: "critique", why: "late" } }));
  });

  test("asks an animatic for four parts, and what is finished for seven", () => {
    assert.deepEqual(POLISH_PARTS.animatic, ["argument", "transitions", "shapes", "reading"]);
    for (const place of ["beat", "film"] as const) {
      assert.equal(POLISH_PARTS[place].length, 7);
      assert.ok(!POLISH_PARTS[place].includes("other"));
    }
  });
});
