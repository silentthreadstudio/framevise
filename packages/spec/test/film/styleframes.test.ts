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

describe("StyleframePlan of as many moments as a file of 1 MiB holds", () => {
  test("is checked in one pass, and names the repeated one", () => {
    const moments = Array.from({ length: 26_000 }, (_, i) => ({ ...moment, id: i.toString(36) }));
    moments.push({ ...moment, id: "0" });
    const started = performance.now();
    const got = StyleframePlan.safeParse({ moments });
    // Comparing each with every other took over a second; one pass takes some 20 ms.
    assert.ok(performance.now() - started < 600);
    assert.deepEqual(got.error?.issues[0]?.path, ["moments", 26_000, "id"]);
    assert.equal(got.error?.issues[0]?.message, "another moment has this id");
  });
});
