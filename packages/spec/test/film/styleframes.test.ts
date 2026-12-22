/** `styleframes/plan.json`: what a plan must hold. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { StyleframePlan } from "../../src/index.ts";

const moment = { id: "hook", beat: "b1-open", t: 0, why: "the first thing seen" };
const fails = (moments: unknown[]) => StyleframePlan.safeParse({ moments }).success === false;

describe("StyleframePlan", () => {
  test("takes moments with an id, a beat, a time and why", () => {
    const plan = { moments: [moment, { ...moment, id: "turn", t: 1.5 }] };
    assert.deepEqual(StyleframePlan.parse(plan), plan);
  });

  test("refuses an empty plan, a repeated id and an unknown field", () => {
    assert.ok(fails([]));
    assert.ok(fails([moment, moment]));
    assert.ok(fails([{ ...moment, format: "9x16" }]));
  });

  test("refuses a missing or unusable field", () => {
    assert.ok(fails([{ ...moment, why: " " }]));
    assert.ok(fails([{ ...moment, t: -0.1 }]));
    assert.ok(fails([{ ...moment, id: "../up" }]));
    assert.ok(fails([{ id: "hook", t: 0, why: "no beat" }]));
  });
});
