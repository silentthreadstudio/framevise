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
import { TOOLS, type Tool, type ToolEntry } from "@framevise/spec";
import { type Terminal, tools } from "../../src/commands/tools/index.ts";
import { type Maker, maker } from "./maker.ts";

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
    tools: TOOLS,
    ...over,
  };
  const install = (id: string) => tools(base).run({ positionals: ["install", id], values: {} });
  return { install, ran, shown, asked };
}

test("shows the exact command, asks once and runs it", async () => {
  const t = terminal();
  assert.equal((await t.install("blender")).exit, undefined);
  assert.ok(t.shown.includes("  brew install --cask blender"));
  assert.equal(t.asked.length, 1);
  assert.deepEqual(t.ran, [["brew", "install", "--cask", "blender"]]);
});

test("runs nothing without a person, a yes, an installer or a button", async () => {
  for (const [over, id, message] of [
    [{ person: () => false }, "ffmpeg", /only for a person at a terminal/],
    [{ ask: async () => "" }, "blender", /Nothing was run/],
    [{}, "ffmpeg", /ffmpeg is on this computer already\. Nothing was run/],
    [{ locate: () => undefined }, "blender", /Homebrew \(brew\.sh\) is not on this computer/],
    [{ platform: "linux" }, "ffmpeg", /does not install/],
  ] as const) {
    const t = terminal(over);
    const answer = await t.install(id);
    assert.match(String((answer.body as { message: string }).message), message);
    assert.deepEqual(t.ran, []);
  }
  await assert.rejects(terminal().install("brew install x"), /there is no tool/);
});

const PROGRAM = "#!/bin/sh\necho tested 1.0\n";

/** The list with a small program in place of ffmpeg, and small libraries, from `server`. */
function listOf(server: Maker): ToolEntry[] {
  const program = server.file("tested 1", "fv-tested", PROGRAM);
  return TOOLS.map((entry) => {
    const fetch = entry.darwin?.fetch;
    if (!entry.darwin || !fetch) return entry;
    if (entry.id === "ffmpeg") {
      const own = { ...fetch, files: [program], tries: [["fv-tested", "--version"]] };
      return { ...entry, darwin: { ...entry.darwin, fetch: own } };
    }
    if (entry.id !== "film-tools") return entry;
    const files = LIBRARIES.map(({ name, version }) => {
      const to = { to: `node_modules/${name}`, part: name };
      return server.file(name, "package.json", JSON.stringify({ version }), to);
    });
    return { ...entry, darwin: { ...entry.darwin, fetch: { ...fetch, files } } };
  });
}

/** An empty home, whose libraries folder holds `names`, and a server that gives out the tools. */
async function atHome(
  names: readonly string[],
  use: (at: {
    home: string;
    folder: string;
    server: Maker;
    here: (over?: Partial<Terminal>) => ReturnType<typeof terminal>;
  }) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "fv-tools-"));
  const folder = join(home, "libraries");
  const packages: Record<string, { version: string }> = {};
  for (const { name, version } of LIBRARIES.filter((l) => names.includes(l.name))) {
    mkdirSync(join(folder, "node_modules", name), { recursive: true });
    writeFileSync(join(folder, "node_modules", name, "package.json"), JSON.stringify({ version }));
    packages[`node_modules/${name}`] = { version };
    writeFileSync(join(folder, "node_modules/.package-lock.json"), JSON.stringify({ packages }));
  }
  const server = await maker();
  const list = listOf(server);
  const here = (over: Partial<Terminal> = {}) =>
    terminal({ home: () => home, tools: list, locate: () => undefined, ...over });
  try {
    await use({ home, folder, server, here });
  } finally {
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
}

const LIBRARIES = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
const ALL = LIBRARIES.map(({ name }) => name);

test("says what is fetched, from whom and where to, and then puts it into the home", () =>
  atHome([], async ({ home, server, here }) => {
    const t = here();
    const answer = await t.install("ffmpeg");
    assert.deepEqual([answer.exit, answer.text], [undefined, ["ffmpeg is ready."]]);
    const to = join(home, "tools", "ffmpeg");
    assert.match(t.shown[1] ?? "", /^framevise fetches tested 1, \d+ MB, from Martin Riedl.*GPL/);
    assert.ok(t.shown[1]?.includes(to));
    assert.equal(readFileSync(join(to, "fv-tested"), "utf8"), PROGRAM);
    assert.deepEqual([t.asked.length, t.ran], [1, []]);

    server.asked.length = 0;
    await here({ ask: async () => "" }).install("ffmpeg");
    assert.deepEqual(server.asked, [], "nothing is fetched without a yes");
  }));

test("a download that breaks off installs nothing and is said in one sentence", () =>
  atHome([], async ({ home, server, here }) => {
    server.instead("tested 1", (response) => response.destroy());
    const answer = await here().install("ffmpeg");
    assert.equal(answer.exit, 1);
    assert.match(
      answer.text?.join() ?? "",
      /^The download of tested 1 did not begin, so nothing was installed/,
    );
    assert.deepEqual(readdirSync(join(home, "tools")), []);
  }));

test("installs nothing that is there already, or that the app is installing", () =>
  atHome([], async ({ server, here }) => {
    for (const [state, says] of [
      ["ready", /is ready\. Nothing was run/],
      ["installing", /is being installed in the app\. Nothing was run/],
    ] as const) {
      const now = { id: "ffmpeg", state } as Tool;
      const t = here({ list: async () => [now] });
      assert.match((await t.install("ffmpeg")).text?.join() ?? "", says);
      assert.deepEqual([t.asked, server.asked], [[], []]);
    }
  }));

test("of the film libraries only the missing ones are fetched and added", () =>
  atHome(ALL.slice(0, 4), async ({ home, folder, server, here }) => {
    writeFileSync(join(folder, "node_modules/three/own.txt"), "as it was");
    const t = here();
    assert.equal((await t.install("film-tools")).exit, undefined);
    assert.deepEqual(server.asked, ALL.slice(4));
    assert.equal(readFileSync(join(folder, "node_modules/three/own.txt"), "utf8"), "as it was");
    assert.deepEqual(readdirSync(home).sort(), ["libraries", "tools"]);

    // With all of them there it asks nothing and fetches nothing.
    const again = await t.install("film-tools");
    assert.match(again.text?.join() ?? "", /is ready\. Nothing was run/);
    assert.deepEqual([t.asked.length, server.asked.length], [1, 2]);
  }));

test("an install of the libraries that fails leaves what was there", () =>
  atHome(ALL.slice(0, 2), async ({ home, folder, server, here }) => {
    server.instead(ALL.at(-1) ?? "", (response) => response.writeHead(500).end());
    assert.equal((await here().install("film-tools")).exit, 1);
    assert.ok(existsSync(join(folder, "node_modules/three/package.json")));
    assert.ok(!existsSync(join(folder, "node_modules/animejs")));
    assert.deepEqual(readdirSync(home).sort(), ["libraries", "tools"]);
  }));

test("installs no library while another window does", () =>
  atHome([], async ({ folder, server, here }) => {
    // The process that started this one runs, and is not this one.
    writeFileSync(`${folder}.by`, String(process.ppid));
    const answer = await here().install("film-tools");
    assert.match(String((answer.body as { message: string }).message), /in another window/);
    assert.deepEqual(server.asked, []);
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
