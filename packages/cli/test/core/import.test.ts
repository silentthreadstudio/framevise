/**
 * `framevise import` refuses a lab or film path holding a control character, the current folder's
 * included, before it reaches the engine; from a clean folder the film it makes is drivable.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { test } from "../spawning.ts";
import { framevise, withRig } from "./helpers.ts";

/** The engine's made-up lab writer, reached by its path in a child process: never imported. */
const MINI_LAB = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "engine",
  "test",
  "film",
  "mini-lab.ts",
);

/** Writes the made-up hash map lab under `root` and returns its folder. */
function miniLab(root: string): string {
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "(await import(process.env.MINI_LAB)).writeMiniLab(process.env.LAB_ROOT)",
    ],
    { env: { ...process.env, MINI_LAB, LAB_ROOT: root } },
  );
  return join(root, "projects", "hashmap");
}

test("import from a clean folder makes a film that next then drives", () =>
  withRig(async ({ root, home }) => {
    const lab = miniLab(join(root, "repo"));
    const cwd = join(root, "clean");
    mkdirSync(cwd);
    const imported = await framevise(["import", lab, "--json"], cwd, home);
    assert.equal(imported.code, 0, imported.stdout);
    const next = await framevise(["next", "--json"], join(cwd, "hashmap"), home);
    assert.equal(next.code, 0, next.stdout);
  }));

test("import into the current folder holding U+202E exits 2 and starts no engine", () =>
  withRig(async ({ root, home }) => {
    const lab = miniLab(join(root, "repo"));
    const cwd = join(root, "imp\u202eort");
    mkdirSync(cwd);
    const run = await framevise(["import", lab, "--json"], cwd, home);
    assert.equal(run.code, 2, run.stdout);
    assert.match((run.json as { message: string }).message, /film folder .*imp\\u202eort/);
    assert.ok(!run.stdout.includes("\u202e"), "the character is escaped");
    assert.equal(existsSync(join(cwd, "hashmap")), false);
    assert.equal(existsSync(enginePaths(home).lock), false);
  }));

test("a lab resolved against a current folder holding U+2028 exits 2 and starts no engine", () =>
  withRig(async ({ root, home }) => {
    const cwd = join(root, "la\u2028bs");
    miniLab(join(cwd, "repo"));
    const run = await framevise(
      ["import", join("repo", "projects", "hashmap"), "--film", join(root, "films", "h"), "--json"],
      cwd,
      home,
    );
    assert.equal(run.code, 2, run.stdout);
    assert.match((run.json as { message: string }).message, /lab folder .*la\\u2028bs/);
    assert.equal(existsSync(enginePaths(home).lock), false);
  }));
