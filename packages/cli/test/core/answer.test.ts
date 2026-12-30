/** `framevise answer`: with a note or without, and never with the note alone. */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { framevise, withRig } from "./helpers.ts";

test("framevise answer says something in the app, and tells what it needs", () =>
  withRig(async ({ root, home }) => {
    const run = (...args: string[]) => framevise(args, root, home);
    await run("new", "lio");
    mkdirSync(join(root, "lio", "show"), { recursive: true });
    const sheet = { say: "An old man.", title: "Lío" };
    writeFileSync(join(root, "lio", "show", "intent.json"), JSON.stringify(sheet));
    assert.equal((await run("show", "intent")).code, 0);
    const own = await run("answer", "Is he old or very old?");
    assert.equal(own.code, 0, own.stdout);
    assert.match(own.stdout, /The user reads it in the app/);
    const alone = await run("answer", "n-1a2b3c4d");
    assert.equal(alone.code, 2);
    assert.match(alone.stdout, /framevise answer \[<note>\] '<your words>'/);
    const none = await run("answer", "n-1a2b3c4d", "Very old.");
    assert.match(none.stdout, /No comment of the user has the id/);
  }));
