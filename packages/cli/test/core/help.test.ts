/** Help: what the binary lists and exits 0 with, without reaching the engine. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { enginePaths } from "@framevise/engine/client";
import { COMMANDS } from "../../src/main.ts";
import { test } from "../spawning.ts";
import { framevise, withRig } from "./helpers.ts";

interface Listed {
  usage: string;
  commands: Record<string, string>;
}

interface One {
  about: string;
  usage: string[];
  options?: Record<string, string>;
}

for (const args of [
  [],
  ["--help"],
  ["help"],
  ["help", "help"],
  ["help", "--help"],
  ["-h"],
  ["--json", "--help"],
]) {
  test(`framevise ${args.join(" ")} lists every command in one line each and exits 0`, () =>
    withRig(async ({ home, film }) => {
      const run = await framevise([...args, "--json"], film, home);
      assert.equal(run.code, 0, run.stdout);
      const { commands } = run.json as Listed;
      assert.deepEqual(Object.keys(commands), Object.keys(COMMANDS));
      for (const [name, about] of Object.entries(commands)) {
        assert.match(about, /^[^\n]{10,80}$/, name);
      }
      assert.equal(existsSync(enginePaths(home).lock), false);
    }));
}

test("every command answers --help with its line and its usage, and exits 0", () =>
  withRig(async ({ home, film }) => {
    for (const name of Object.keys(COMMANDS)) {
      const run = await framevise([name, "--help", "--json"], film, home);
      assert.equal(run.code, 0, `${name}: ${run.stdout}`);
      const { about, usage } = run.json as One;
      assert.ok(about.length > 0, name);
      assert.ok(usage.length > 0, name);
      for (const line of usage) assert.ok(line.startsWith(`framevise ${name} `), line);
    }
    assert.equal(existsSync(enginePaths(home).lock), false);
  }));

test("help says what each option in the usage does", () =>
  withRig(async ({ home, film }) => {
    for (const name of Object.keys(COMMANDS)) {
      const run = await framevise([name, "--help", "--json"], film, home);
      const { usage, options = {} } = run.json as One;
      const flags = new Set(usage.join(" ").match(/--[a-z][a-z-]*/g));
      assert.deepEqual(Object.keys(options).sort(), [...flags].sort(), name);
      for (const [flag, says] of Object.entries(options)) assert.match(says, /^[^\n]{10,}$/, flag);
    }
    const made = (await framevise(["new", "--help", "--json"], film, home)).json as One;
    assert.match(made.options?.["--dir"] ?? "", /film folder/);
    const installed = (await framevise(["install", "--help", "--json"], film, home)).json as One;
    assert.match(installed.options?.["--film"] ?? "", /project/);
    const drawn = (await framevise(["render", "--help", "--json"], film, home)).json as One;
    assert.match(drawn.options?.["--format"] ?? "", /sketch/);
  }));

test("help names each subcommand of a group, or the one asked for", () =>
  withRig(async ({ home, film }) => {
    const group = (await framevise(["gate", "--help", "--json"], film, home)).json as One;
    assert.deepEqual(
      group.usage.map((line) => line.split(" ")[2]),
      ["open", "wait", "decide"],
    );
    const one = (await framevise(["help", "gate", "open", "--json"], film, home)).json as One;
    assert.deepEqual(one.usage, ["framevise gate open <stage> [--film <dir>] [--json]"]);
    const leaf = (await framevise(["new", "--json", "--help"], film, home)).json as One;
    assert.match(leaf.usage[0] ?? "", /^framevise new <slug> /);
  }));

test("-h does what --help does after a command or a group", () =>
  withRig(async ({ home, film }) => {
    for (const args of [
      ["new", "-h"],
      ["gate", "-h"],
      ["--json", "new", "-h"],
    ]) {
      const run = await framevise([...args, "--json"], film, home);
      assert.equal(run.code, 0, `${args.join(" ")}: ${run.stdout}`);
      assert.ok((run.json as One).usage.length > 0);
    }
  }));

test("help for a command that is not there is a usage error", () =>
  withRig(async ({ home, film }) => {
    for (const args of [
      ["help", "frobnicate"],
      ["gate", "close", "--help"],
    ]) {
      const run = await framevise([...args, "--json"], film, home);
      assert.equal(run.code, 2, run.stdout);
      assert.equal((run.json as { error: string }).error, "usage");
    }
  }));
