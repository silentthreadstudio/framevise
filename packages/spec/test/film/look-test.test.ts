/** `look/test/plan.json`, what the owner is told of the early test, and a row's drawing time. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Drew, EarlyTest, LookTestPlan } from "../../src/index.ts";

const plan = { from: { beat: "hook", t: 2.6 }, to: { beat: "answer", t: 1.4 } };
const failed = { why: "the grains read as noise", instead: "one large grain" };
const fails = (value: unknown) => LookTestPlan.safeParse(value).success === false;

describe("LookTestPlan", () => {
  test("takes where the cut starts and ends, and that the test failed", () => {
    assert.deepEqual(LookTestPlan.parse(plan), plan);
    assert.deepEqual(LookTestPlan.parse({ ...plan, failed }), { ...plan, failed });
  });

  test("refuses a missing, unknown or unusable field", () => {
    assert.ok(fails({ from: plan.from }));
    assert.ok(fails({ ...plan, join: true }));
    assert.ok(fails({ ...plan, from: { beat: "../up", t: 0 } }));
    assert.ok(fails({ ...plan, to: { beat: "answer", t: -0.1 } }));
    assert.ok(fails({ ...plan, failed: { why: "no other way" } }));
    assert.ok(fails({ ...plan, failed: { why: "two\nlines", instead: "one" } }));
  });
});

describe("EarlyTest", () => {
  test("is the sentences, with the video when there is one", () => {
    const told = { told: ["There is no test to play."], failed: true as const };
    assert.deepEqual(EarlyTest.parse(told), told);
    const played = { told: ["The early test."], path: "look/test/test.mp4" };
    assert.deepEqual(EarlyTest.parse(played), played);
    assert.equal(EarlyTest.safeParse({ told: [] }).success, false);
    assert.equal(EarlyTest.safeParse({ ...played, failed: false }).success, false);
  });
});

describe("Drew", () => {
  test("is the frames and milliseconds of a render, and of what", () => {
    const of = { beat: "hook", format: "4x5", picture: "abc" };
    assert.deepEqual(Drew.parse({ frames: 48, ms: 41000, of }), { frames: 48, ms: 41000, of });
    assert.deepEqual(Drew.parse({ frames: 1, ms: 0 }), { frames: 1, ms: 0 });
    assert.equal(Drew.safeParse({ frames: 1.5, ms: 1 }).success, false);
    assert.equal(Drew.safeParse({ frames: 1, ms: -1 }).success, false);
  });
});
