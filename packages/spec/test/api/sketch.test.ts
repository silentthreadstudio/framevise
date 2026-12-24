import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RenderRequest, SubmitResponse } from "../../src/index.ts";

describe("an idea's sketch in the api", () => {
  const target = (target: string) => RenderRequest.safeParse({ film: "/films/a", target }).success;

  test("render takes sketches/<idea>, and no other path", () => {
    assert.ok(target("sketches/the-thread"));
    for (const bad of ["sketches/", "sketches/../x", "sketches/a/b", "beats/b1", "Sketches/a"]) {
      assert.ok(!target(bad), bad);
    }
  });

  test("an ok submit may carry notes, and is as before without them", () => {
    assert.ok(SubmitResponse.safeParse({ ok: true, gate: "concept" }).success);
    assert.ok(SubmitResponse.safeParse({ ok: true, notes: ["one"] }).success);
    assert.ok(!SubmitResponse.safeParse({ ok: true, notes: [] }).success);
  });
});
