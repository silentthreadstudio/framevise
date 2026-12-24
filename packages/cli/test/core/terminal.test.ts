/**
 * What a person at a terminal reads in words, and that a pipe or an agent reads the same JSON and
 * exit code as ever.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { enginePaths } from "@framevise/engine/client";
import { type Rig, withRig } from "../install/helpers.ts";
import { test } from "../spawning.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");
const TERMINAL = join(import.meta.dirname, "..", "terminal.ts");

function run(rig: Rig, script: string, args: string[]) {
  const env = { HOME: rig.home, PATH: rig.bin, FRAMEVISE_HOME: join(rig.root, "engine") };
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      [script, ...args],
      { cwd: rig.project, env },
      (error, stdout, stderr) => {
        const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

test("status with no film says so in words at a terminal, and in JSON to a pipe", () =>
  withRig(async (rig) => {
    const piped = await run(rig, MAIN, ["status"]);
    assert.equal(piped.code, 2);
    assert.equal((JSON.parse(piped.stdout) as { error: string }).error, "usage");
    assert.equal(piped.stderr, "");

    const shown = await run(rig, TERMINAL, ["status"]);
    assert.equal(shown.code, 2);
    assert.equal(
      shown.stdout,
      "No film in this folder or above it.\n" +
        "For a film you have, run this in its folder. For a new one, ask Claude Code or OpenCode,\n" +
        "or run: framevise new <slug>\n",
    );
    assert.equal(shown.stderr, "");

    const asked = await run(rig, TERMINAL, ["status", "--json"]);
    assert.deepEqual(JSON.parse(asked.stdout), JSON.parse(piped.stdout));
    assert.ok(!existsSync(enginePaths(join(rig.root, "engine")).lock), "no engine was started");
  }));

test("status keeps the answer that names the films below, and the one for a wrong --film", () =>
  withRig(async (rig) => {
    mkdirSync(join(rig.project, "tide"));
    writeFileSync(join(rig.project, "tide/film.json"), "{}");
    for (const args of [["status"], ["status", "--film", "nowhere"]]) {
      const shown = await run(rig, TERMINAL, args);
      assert.equal(shown.code, 2);
      assert.equal((JSON.parse(shown.stdout) as { error: string }).error, "usage");
    }
  }));

test("install ends with what to do next at a terminal, and adds nothing to a pipe", () =>
  withRig(async (rig) => {
    const args = ["install", "--host", "claude"];
    const piped = await run(rig, MAIN, args);
    assert.equal(piped.code, 0, piped.stderr);
    const { next } = JSON.parse(piped.stdout) as { next: string };

    const shown = await run(rig, TERMINAL, args);
    assert.equal(shown.code, 0, shown.stderr);
    const lines = shown.stdout.trimEnd().split("\n");
    assert.equal(lines.at(-1), `framevise: next: ${next}`);
    assert.equal((JSON.parse(lines.slice(0, -1).join("\n")) as { next: string }).next, next);

    const asked = await run(rig, TERMINAL, [...args, "--json"]);
    assert.equal(asked.stdout.trimEnd().split("\n").length, 1);
  }));

test("--version says the checkout's version, as JSON to a pipe", () =>
  withRig(async (rig) => {
    const file = readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8");
    const { version } = JSON.parse(file) as { version: string };
    const piped = await run(rig, MAIN, ["--version"]);
    assert.equal(piped.code, 0, piped.stdout);
    assert.deepEqual(JSON.parse(piped.stdout), { version });
    assert.equal((await run(rig, TERMINAL, ["--version"])).stdout, `framevise ${version}\n`);
    const asked = await run(rig, TERMINAL, ["--json", "--version"]);
    assert.deepEqual(JSON.parse(asked.stdout), { version });
  }));
