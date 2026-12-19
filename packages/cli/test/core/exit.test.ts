/** Each engine refusal and client failure maps to its stable exit code (plan § 4.1). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EngineError, EngineUnavailableError } from "@framevise/engine/client";
import type { ApiError } from "@framevise/spec";
import { failure, UsageError } from "../../src/output/index.ts";

const refusals: [ApiError["error"], number][] = [
  ["bad_request", 2],
  ["not_found", 2],
  ["out_of_order", 3],
  ["validation", 4],
  ["budget", 6],
];

for (const [error, exit] of refusals) {
  test(`an engine ${error} refusal exits ${exit} with its body as is`, () => {
    const body: ApiError = { error, message: "no" };
    assert.deepEqual(failure(new EngineError(409, body)), { body, exit });
  });
}

test("a usage error exits 2, no engine 5, anything else 1", () => {
  assert.equal(failure(new UsageError("x")).exit, 2);
  assert.equal(failure(new EngineUnavailableError("x")).exit, 5);
  assert.deepEqual(failure(new Error("boom")), {
    body: { error: "internal", message: "boom" },
    exit: 1,
  });
});
