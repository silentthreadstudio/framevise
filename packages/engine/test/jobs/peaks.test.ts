/** The measured peaks every runner declares from (A18). */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Resources } from "@framevise/spec";
import { declared, PEAKS } from "../../src/jobs/index.ts";

describe("measured peaks", () => {
  test("every row is a valid declaration with the measurement it came from", () => {
    for (const [kind, peak] of Object.entries(PEAKS)) {
      assert.ok(Resources.safeParse(declared(peak)).success, `${kind} is not a valid declaration`);
      assert.ok(peak.source.length > 0, `${kind} has no source`);
    }
  });

  test("the HyperFrames render takes a GPU slot; ACE-Step runs alone", () => {
    assert.deepEqual(declared(PEAKS.hyperframes), { memGb: 0.8, gpu: "heavy" });
    assert.equal(declared(PEAKS["ace-step-1.5"]).exclusive, true);
  });
});
