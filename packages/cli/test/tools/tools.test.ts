/** `framevise tools install` is a person's alone, asks once and runs the list's own command. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Terminal, tools } from "../../src/commands/tools/index.ts";

function terminal(over: Partial<Terminal> = {}) {
  const ran: string[][] = [];
  const shown: string[] = [];
  const asked: string[] = [];
  const base: Terminal = {
    person: () => true,
    ask: async (question) => {
      asked.push(question);
      return "y";
    },
    run: async (argv) => {
      ran.push([...argv]);
      return 0;
    },
    locate: (program) => program,
    platform: "darwin",
    arch: "arm64",
    print: (line) => shown.push(line),
    list: async () => [],
    home: () => join(tmpdir(), "fv-tools-nowhere"),
    ...over,
  };
  const install = (id: string) => tools(base).run({ positionals: ["install", id], values: {} });
  return { install, ran, shown, asked };
}

test("shows the exact command, asks once and runs it", async () => {
  const t = terminal();
  assert.equal((await t.install("ffmpeg")).exit, undefined);
  assert.ok(t.shown.includes("  brew install ffmpeg"));
  assert.equal(t.asked.length, 1);
  assert.deepEqual(t.ran, [["brew", "install", "ffmpeg"]]);
});

test("runs nothing without a person, a yes, an installer or a button", async () => {
  for (const [over, id, message] of [
    [{ person: () => false }, "ffmpeg", /only for a person at a terminal/],
    [{ ask: async () => "" }, "ffmpeg", /Nothing was run/],
    [{ locate: () => undefined }, "ffmpeg", /Homebrew \(brew\.sh\) is not on this computer/],
    [{ platform: "linux" }, "ffmpeg", /does not install/],
  ] as const) {
    const t = terminal(over);
    const answer = await t.install(id);
    assert.match(String((answer.body as { message: string }).message), message);
    assert.deepEqual(t.ran, []);
  }
  await assert.rejects(terminal().install("brew install x"), /there is no tool/);
});

test("the film libraries go into one folder of framevise's home", async () => {
  const home = mkdtempSync(join(tmpdir(), "fv-tools-"));
  const t = terminal({ home: () => home });
  await t.install("film-tools");
  rmSync(home, { recursive: true, force: true });
  assert.deepEqual(t.ran[0]?.slice(0, 4), ["npm", "install", "--prefix", join(home, "libraries")]);
});

test("stops at the first step that fails", async () => {
  const ran: string[][] = [];
  const t = terminal({
    run: async (argv) => {
      ran.push([...argv]);
      return 2;
    },
  });
  assert.equal((await t.install("voices")).exit, 1);
  assert.equal(ran.length, 1);
});

test("the command itself refuses where no person is, such as an agent's shell", () => {
  const home = mkdtempSync(join(tmpdir(), "fv-tools-"));
  const main = new URL("../../src/main.ts", import.meta.url).pathname;
  const done = spawnSync(process.execPath, [main, "tools", "install", "ffmpeg"], {
    env: { ...process.env, FRAMEVISE_HOME: home },
    encoding: "utf8",
    input: "y\n",
  });
  rmSync(home, { recursive: true, force: true });
  assert.equal(done.status, 3);
  assert.match(done.stdout, /only for a person at a terminal/);
});
