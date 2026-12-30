/** What a command says while framevise takes long to start, and that a host's hook says nothing. */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { enginePaths } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { framevise, STARTING, withRig } from "./helpers.ts";

test("a command says once that framevise is starting, and a hook does not", () =>
  withRig(async ({ film, home }) => {
    const { starting } = enginePaths(home);
    // Another program that is starting the engine, and takes its time.
    writeFileSync(starting, `${process.pid}`);
    setTimeout(() => rmSync(starting), 4_000);
    const [status, hook] = await Promise.all([
      framevise(["status", "--json"], film, home),
      framevise(["hook", "stop"], film, home, "{}"),
    ]);
    assert.equal(status.code, 0);
    assert.equal(status.stderr, STARTING);
    assert.equal(hook.stderr, "");
  }));
