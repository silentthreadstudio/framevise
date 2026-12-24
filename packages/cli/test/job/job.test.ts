/** `framevise job`, run as the binary: what it prints and exits with before any voice. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { framevise, withRig } from "../core/helpers.ts";

test("job run voice exits 2 on a bad call and 3 at a step that does not allow it", () =>
  withRig(async ({ film, home }) => {
    for (const args of [
      ["job"],
      ["job", "run"],
      ["job", "run", "music"],
      ["job", "run", "voice", "b1"],
      ["job", "run", "voice", "--with", "none"],
      ["job", "run", "voice", "--voice", "../x"],
      ["job", "run", "voice", "--speed", "0.5"],
      ["job", "run", "voice", "--speed", "fast"],
      ["job", "run", "voice", "--id", "A Take"],
      ["job", "cancel"],
    ]) {
      const bad = await framevise([...args, "--json"], film, home);
      assert.equal(bad.code, 2, `${args.join(" ")}: ${bad.stdout}`);
    }
    const early = await framevise(["job", "run", "voice", "--json"], film, home);
    assert.equal(early.code, 3, early.stdout);
  }));

test("job list shows the film's jobs, and job cancel refuses an id the film lacks", () =>
  withRig(async ({ film, home }) => {
    const list = await framevise(["job", "list", "--json"], film, home);
    assert.equal(list.code, 0, list.stdout);
    assert.deepEqual((list.json as { jobs: unknown[] }).jobs, []);
    const none = await framevise(["job", "cancel", "no-such", "--json"], film, home);
    assert.equal(none.code, 2, none.stdout);
    assert.match(none.stdout, /no job no-such/);
  }));
