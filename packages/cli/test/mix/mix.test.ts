/** `framevise mix`, run as the binary: what it prints and exits with before any mix. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";

test("mix exits 2 on a bad call and 3 at a step that does not allow it", () =>
  withRig(async ({ film, home }) => {
    for (const args of [
      ["mix", "b1"],
      ["mix", "--beat", "No Beat"],
      ["mix", "--format", "4x3"],
    ]) {
      const bad = await framevise([...args, "--json"], film, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }
    const early = await framevise(["mix", "--json"], film, home);
    assert.equal(early.code, 3, early.stdout);
  }));
