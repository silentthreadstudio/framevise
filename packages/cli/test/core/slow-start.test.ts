/** What a command says while framevise takes long to start, and that a host's hook says nothing. */
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { enginePaths } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { framevise, STARTING, withRig } from "./helpers.ts";

test("a command says once that framevise is starting, and a hook does not", () =>
  withRig(async ({ film, home }) => {
    const { starting } = enginePaths(home);
    // Another program that is starting the engine. It takes until the command has said so and the
    // hook, which waits longer than it takes a command to say it, has given up.
    writeFileSync(starting, `${process.pid}`);
    let said = () => {};
    const spoken = new Promise<void>((resolve) => {
      said = resolve;
    });
    const waiting = framevise(["status", "--json"], film, home, "", said);
    const hook = await framevise(["hook", "stop"], film, home, "{}");
    await Promise.race([spoken, waiting]);
    rmSync(starting);
    const status = await waiting;
    assert.equal(status.code, 0);
    assert.equal(status.stderr, STARTING);
    assert.equal(hook.stderr, "");
  }));
