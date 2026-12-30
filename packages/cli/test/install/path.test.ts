/** What install answers about the PATH the host will use, and the next step it ends with. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { pathFix } from "../../src/commands/install/host.ts";
import { install } from "../../src/commands/install/run.ts";
import { test } from "../spawning.ts";
import { type Rig, script, withRig } from "./helpers.ts";

const claude = { permissions: true, stopHook: false };

/** Bun's folder, so install can ask it where `bun link` puts a command. */
const BUN = process.versions.bun
  ? dirname(process.execPath)
  : (process.env.PATH ?? "")
      .split(delimiter)
      .find((dir) => dir !== "" && existsSync(join(dir, "bun")));

/** The rig with no `framevise` on the PATH and Bun's global bin under its HOME. */
function unlinked(rig: Rig): string {
  rmSync(join(rig.bin, "framevise"));
  rig.ctx.env = { HOME: rig.home, PATH: [rig.bin, BUN].join(delimiter) };
  return join(rig.home, ".bun", "bin");
}

const run = (rig: Rig) => install(rig.ctx, { host: "claude", scope: "project", answers: claude });

/** A `framevise` where `bun link` would put it. */
function linked(binDir: string): void {
  mkdirSync(binDir, { recursive: true });
  script(join(binDir, "framevise"), "exit 0");
  chmodSync(join(binDir, "framevise"), 0o755);
}

test("with framevise on the PATH, install only says what to do next", () =>
  withRig(async (rig) => {
    const result = await run(rig);
    assert.ok(!result.notes.some((note) => note.includes("PATH")), result.notes.join("\n"));
    assert.equal(result.next, `open Claude Code in "${rig.project}" and tell it your idea`);
    assert.equal(Object.keys(result).at(-1), "next");
  }));

test("not linked and Bun's bin off the PATH: one command does both", () =>
  withRig(async (rig) => {
    const binDir = unlinked(rig);
    const result = await run(rig);
    assert.ok(
      result.notes.some((n) => n.includes("not on the PATH")),
      result.notes.join("\n"),
    );
    const note = result.path_fix ?? "";
    const cli = join(rig.source, "packages", "cli");
    assert.ok(note.includes(`bun link --cwd=${cli} && export PATH=`), note);
    assert.ok(note.includes(`${binDir}:"$PATH"`), note);
    assert.match(result.next, /tell it your idea/);
    assert.match(result.next, /that terminal/);
  }));

test("linked with Bun's bin off the PATH: the command only adds it", () =>
  withRig(async (rig) => {
    linked(unlinked(rig));
    const note = (await run(rig)).path_fix ?? "";
    assert.ok(note.includes("export PATH="), note);
    assert.ok(!note.includes("bun link"), note);
  }));

test("Bun's bin on the PATH and nothing linked: the command only links", () =>
  withRig(async (rig) => {
    const binDir = unlinked(rig);
    mkdirSync(binDir, { recursive: true });
    // The PATH may spell the folder another way than Bun does.
    symlinkSync(binDir, join(rig.root, "onpath"));
    rig.ctx.env.PATH = [rig.ctx.env.PATH, join(rig.root, "onpath")].join(delimiter);
    const note = (await run(rig)).path_fix ?? "";
    assert.ok(note.includes("bun link --cwd="), note);
    assert.ok(!note.includes("export"), note);
  }));

test("the compiled program is linked where no password is needed, and its command then runs", () =>
  withRig(async (rig) => {
    const program = join(rig.root, "My Apps", "framevise");
    mkdirSync(join(program, "bin"), { recursive: true });
    script(join(program, "bin", "framevise"), "echo packed");
    rmSync(join(rig.bin, "framevise"));
    const env = { HOME: rig.home, PATH: [rig.bin, "/usr/bin", "/bin"].join(delimiter) };
    const fix = () => pathFix(env, rig.home, program, true) ?? "";
    const sh = (line: string) =>
      execFileSync("/bin/sh", ["-e", "-c", `${line}\nframevise`], { env, encoding: "utf8" });

    const first = fix();
    assert.equal(sh(first), "packed\n");
    assert.doesNotMatch(first, /bun/);

    // Linked by now, or the folder on the PATH by now: only what is still missing.
    const added = fix();
    assert.match(added, /^export PATH=/);
    assert.equal(sh(added), "packed\n");
    const bin = join(rig.home, ".local", "bin");
    rmSync(join(bin, "framevise"));
    env.PATH = [env.PATH, bin].join(delimiter);
    assert.doesNotMatch(fix(), /export/);
    assert.equal(sh(fix()), "packed\n");
    assert.equal(pathFix(env, rig.home, program, true), undefined);
  }));
