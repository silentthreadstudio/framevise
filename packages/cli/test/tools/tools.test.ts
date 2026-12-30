/** `framevise tools install` is a person's alone, asks once and runs the list's own command. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TOOLS } from "@framevise/spec";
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

/** A home whose libraries folder holds `names`, and an npm that adds what it is told to. */
async function withLibraries(
  names: readonly string[],
  use: (at: {
    home: string;
    folder: string;
    npm: (argv: readonly string[]) => Promise<number>;
  }) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "fv-tools-"));
  const folder = join(home, "libraries");
  const lock = join(folder, "node_modules/.package-lock.json");
  const add = (name: string, version: string) => {
    const packages = existsSync(lock) ? JSON.parse(readFileSync(lock, "utf8")).packages : {};
    mkdirSync(join(folder, "node_modules", name), { recursive: true });
    writeFileSync(join(folder, "node_modules", name, "package.json"), JSON.stringify({ version }));
    packages[`node_modules/${name}`] = { version };
    writeFileSync(lock, JSON.stringify({ packages }));
  };
  for (const { name, version } of LIBRARIES) if (names.includes(name)) add(name, version);
  const npm = async (argv: readonly string[]) => {
    for (const word of argv) {
      const [, name, version] = /^(.+)@(\d[^@]*)$/.exec(word) ?? [];
      if (name && version) add(name, version);
    }
    return 0;
  };
  try {
    await use({ home, folder, npm });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const LIBRARIES = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
const ALL = LIBRARIES.map(({ name }) => name);
const added = (argv: readonly string[] = []) => argv.filter((word) => /@\d/.test(word));

test("of the film libraries only the missing ones are shown and added", () =>
  withLibraries(ALL.slice(0, 4), async ({ home, folder, npm }) => {
    writeFileSync(join(folder, "node_modules/three/own.txt"), "as it was");
    const ran: string[][] = [];
    const t = terminal({
      home: () => home,
      run: (argv) => {
        ran.push([...argv]);
        return npm(argv);
      },
    });
    assert.equal((await t.install("film-tools")).exit, undefined);
    assert.deepEqual(ran[0]?.slice(0, 4), ["npm", "install", "--prefix", folder]);
    const missing = LIBRARIES.slice(4).map(({ name, version }) => `${name}@${version}`);
    assert.deepEqual(added(ran[0]), missing);
    assert.deepEqual(added(t.shown[1]?.split(" ")), missing);
    assert.equal(readFileSync(join(folder, "node_modules/three/own.txt"), "utf8"), "as it was");
    assert.deepEqual(readdirSync(home), ["libraries"]);

    // With all of them there it asks nothing and runs nothing.
    const again = await t.install("film-tools");
    assert.match(again.text?.join() ?? "", /is ready\. Nothing was run/);
    assert.deepEqual([t.asked.length, ran.length], [1, 1]);
  }));

test("an install of the libraries that fails leaves what was there", () =>
  withLibraries(ALL.slice(0, 2), async ({ home, folder }) => {
    for (const code of [1, 0]) {
      const t = terminal({
        home: () => home,
        run: async () => {
          rmSync(join(folder, "node_modules"), { recursive: true });
          return code;
        },
      });
      assert.equal((await t.install("film-tools")).exit, 1);
      assert.ok(existsSync(join(folder, "node_modules/three/package.json")));
      assert.deepEqual(readdirSync(home), ["libraries"]);
    }
  }));

test("installs no library while another window does", () =>
  withLibraries([], async ({ home, folder }) => {
    // The process that started this one runs, and is not this one.
    writeFileSync(`${folder}.by`, String(process.ppid));
    const t = terminal({ home: () => home });
    const answer = await t.install("film-tools");
    assert.match(String((answer.body as { message: string }).message), /in another window/);
    assert.deepEqual(t.ran, []);
  }));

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
