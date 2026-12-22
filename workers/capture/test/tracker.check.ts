/** The one private call into the driver: a driver that has changed it is told by name. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { tracker } from "../src/navigation.ts";

describe("the driver's private tracker of a frame", () => {
  const frame = { pendingDocument: () => undefined };
  const page = (frameManager: object) => ({ _connection: { toImpl: () => ({ frameManager }) } });
  const changed =
    /^Error: playwright-core 1\.66\.1 has changed how it tracks a frame's navigation; check Navigation\.watch before moving off 1\.66\.1$/;

  test("is taken when it is all there", () => {
    const whole = { frame: () => frame, frameAbortedNavigation() {} };
    assert.equal(tracker(page(whole), "f"), whole);
  });

  for (const [name, broken] of [
    ["no way to it", {}],
    ["no word for an aborted navigation", page({ frame: () => frame })],
    ["no such frame", page({ frame: () => null, frameAbortedNavigation() {} })],
    ["no pending document", page({ frame: () => ({}), frameAbortedNavigation() {} })],
  ] as const) {
    test(`fails by name with ${name}`, () => {
      assert.throws(() => tracker(broken, "f"), changed);
    });
  }
});
