/** Headroom for the owner's work: heavy jobs pause while load > 20 or free memory < 30 %. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_HEADROOM, pauseReason, readMachineLoad } from "../../src/jobs/index.ts";

describe("headroom", () => {
  test("pauses above a load of 20, not at it", () => {
    assert.equal(pauseReason({ load: 20, freePct: 80 }, DEFAULT_HEADROOM), undefined);
    assert.equal(
      pauseReason({ load: 20.5, freePct: 80 }, DEFAULT_HEADROOM),
      "paused: load 20.5 is above 20",
    );
  });

  test("pauses under 30 % free memory, not at it", () => {
    assert.equal(pauseReason({ load: 1, freePct: 30 }, DEFAULT_HEADROOM), undefined);
    assert.equal(
      pauseReason({ load: 1, freePct: 29 }, DEFAULT_HEADROOM),
      "paused: free memory 29 % is under 30 %",
    );
  });

  test("reads this machine's load and free memory", async () => {
    const { load, freePct } = await readMachineLoad();
    assert.ok(load >= 0, `load ${load}`);
    assert.ok(freePct >= 0 && freePct <= 100, `free ${freePct} %`);
  });
});
