/** The film libraries: installed once into the home, and copied into each new film. No npm runs. */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { TOOLS, type Tool } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths, librariesFolder } from "../../src/client/paths.ts";
import type { Exit, Spawn } from "../../src/jobs/proc/index.ts";
import { createTools } from "../../src/tools/index.ts";

const parts = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
const listed = Object.fromEntries(parts.map(({ name, version }) => [name, version]));

function write(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** What npm would leave under the prefix of `these`, beside what is there. */
function installed(prefix: string, these: Record<string, string> = listed) {
  const modules = join(prefix, "node_modules");
  const lock = join(modules, ".package-lock.json");
  const { packages } = existsSync(lock) ? JSON.parse(readFileSync(lock, "utf8")) : { packages: {} };
  for (const [name, version] of Object.entries(these)) {
    write(join(modules, name, "package.json"), JSON.stringify({ version }));
    write(join(modules, name, "build/index.js"), name);
    packages[`node_modules/${name}`] = { version };
  }
  write(lock, JSON.stringify({ packages }));
}

/** `three@0.188.0`, and names with an @ of their own, as npm is given them. */
const named = (argv: readonly string[]) =>
  Object.fromEntries(
    argv.flatMap((word) => {
      const [, name = "", version = ""] = /^(.+)@(\d[^@]*)$/.exec(word) ?? [];
      return name ? [[name, version]] : [];
    }),
  );

/** The engine's tools over an npm that does what `npm` says. */
async function over(
  npm: (argv: readonly string[], prefix: string) => number | Promise<number>,
  use: (at: {
    libraries: string;
    films: () => Promise<Tool>;
    press: () => Promise<Tool>;
    ran: string[][];
    again: () => ReturnType<typeof createTools>;
  }) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "fv-libs-"));
  const ran: string[][] = [];
  const spawn: Spawn = (argv) => {
    const prefix = argv[argv.indexOf("--prefix") + 1] ?? "";
    if (argv[0] === "npm") ran.push([...argv]);
    const code = argv[0] === "npm" ? npm(argv, prefix) : 0;
    const exited = Promise.resolve(code).then((code): Exit => ({ code, signal: null, stderr: "" }));
    return { pid: 1, exited, kill: () => true };
  };
  const again = () =>
    createTools({
      ...{ spawn, home, audio: join(home, "audio"), locate: (program: string) => program },
      ...{ platform: "darwin", arch: "arm64" },
    });
  const tools = again();
  const films = async () =>
    (await tools.list(true)).tools.find((t) => t.id === "film-tools") as Tool;
  const press = async () => {
    await tools.install("film-tools");
    for (;;) {
      const now = (await tools.list()).tools.find((t) => t.id === "film-tools") as Tool;
      if (now.state !== "installing") return now;
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  try {
    await use({ libraries: librariesFolder(home), films, press, ran, again });
  } finally {
    await tools.close();
    rmSync(home, { recursive: true, force: true });
  }
}

const states = (tool: Tool) => tool.parts?.map(({ state }) => state);
const only = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, listed[name] ?? ""]));

test("with none there all six are missing, and the command names all six", () =>
  over(
    () => 0,
    async ({ films }) => {
      const tool = await films();
      assert.deepEqual([tool.state, tool.why], ["missing", undefined]);
      assert.deepEqual(states(tool), Array(6).fill("missing"));
      assert.deepEqual(named(tool.command?.split(" ") ?? []), listed);
      assert.equal(tool.install?.runs, tool.command);
    },
  ));

test("with some there only the missing ones are named and installed, and the rest is untouched", () =>
  over(
    (argv, prefix) => {
      installed(prefix, named(argv));
      return 0;
    },
    async ({ libraries, films, press, ran }) => {
      installed(libraries, only("three", "pixi.js", "animejs", "opentype.js"));
      const own = join(libraries, "node_modules/three/build/index.js");
      writeFileSync(own, "as it was");
      const tool = await films();
      assert.deepEqual([tool.state, tool.why], ["missing", "2 of 6 are not there."]);
      assert.deepEqual(states(tool), [...Array(4).fill("ready"), "missing", "missing"]);
      const missing = only("@dimforge/rapier2d-deterministic-compat", "@lottiefiles/dotlottie-web");
      assert.deepEqual(named(tool.command?.split(" ") ?? []), missing);
      const after = await press();
      assert.deepEqual([after.state, states(after)], ["ready", Array(6).fill("ready")]);
      assert.deepEqual(named(ran[0] ?? []), missing);
      assert.equal(readFileSync(own, "utf8"), "as it was");
      for (const left of ["before", "partial", "by"])
        assert.ok(!existsSync(`${libraries}.${left}`));
    },
  ));

test("one in another version is told as that, and replaced only by a press", () =>
  over(
    (argv, prefix) => {
      installed(prefix, named(argv));
      return 0;
    },
    async ({ libraries, films, press, ran }) => {
      installed(libraries, { ...listed, three: "0.1.0" });
      const old = await films();
      assert.deepEqual(
        [old.state, old.why, old.parts?.[0]?.state, old.parts?.[0]?.found],
        ["missing", "three is 0.1.0 there, and 0.188.0 is wanted.", "other", "0.1.0"],
      );
      assert.equal(ran.length, 0);
      assert.equal((await press()).state, "ready");
      assert.deepEqual(named(ran[0] ?? []), only("three"));
    },
  ));

test("an install that fails halfway leaves what was there before, and says why", () =>
  over(
    (_argv, prefix) => {
      // It has begun to change the folder when the network goes.
      rmSync(join(prefix, "node_modules/three"), { recursive: true });
      rmSync(join(prefix, "node_modules/.package-lock.json"));
      write(join(prefix, "node_modules/half/package.json"), "{");
      return 1;
    },
    async ({ libraries, press }) => {
      installed(libraries, only("three", "pixi.js"));
      const failed = await press();
      assert.equal(failed.state, "failed");
      assert.match(String(failed.why), /ended with code 1/);
      assert.deepEqual(states(failed)?.slice(0, 3), ["ready", "ready", "missing"]);
      const three = join(libraries, "node_modules/three/build/index.js");
      assert.equal(readFileSync(three, "utf8"), "three");
      assert.ok(!existsSync(join(libraries, "node_modules/half")));
    },
  ));

test("what an engine left behind in the middle of an install is put back by the next one", () =>
  over(
    () => 0,
    async ({ libraries, films, again }) => {
      installed(`${libraries}.before`, only("three"));
      write(join(libraries, "node_modules/half/package.json"), "{");
      await again().close();
      assert.equal(states(await films())?.[0], "ready");
      assert.ok(!existsSync(join(libraries, "node_modules/half")));
    },
  ));

test("while a terminal installs, the engine neither installs nor puts anything back", () =>
  over(
    () => 0,
    async ({ libraries, films, press, ran, again }) => {
      installed(libraries, only("three", "pixi.js"));
      installed(`${libraries}.before`, only("three"));
      // The process that started this one runs, and is not this one.
      writeFileSync(`${libraries}.by`, String(process.ppid));
      await again().close();
      assert.deepEqual(states(await films())?.slice(0, 2), ["ready", "ready"]);
      const refused = await press();
      assert.equal(refused.state, "failed");
      assert.match(String(refused.why), /in another window/);
      assert.equal(ran.length, 0);
      assert.ok(existsSync(`${libraries}.before`) && existsSync(`${libraries}.by`));
    },
  ));

test("one press installs the six into the home, and each new film gets its own copy", async () => {
  const root = mkdtempSync(join(tmpdir(), "fv-libs-"));
  const home = join(root, "home");
  const libraries = librariesFolder(home);
  const ran: string[][] = [];
  const spawn: Spawn = (argv) => {
    ran.push([...argv]);
    // Only npm's install writes, and only into the test's home: every other command is a look.
    const at = argv.indexOf("--prefix");
    if (at > 0) {
      assert.equal(argv[at + 1], libraries);
      installed(libraries);
    }
    const exited = Promise.resolve<Exit>({ code: 0, signal: null, stderr: "" });
    return { pid: 1, exited, kill: () => true };
  };
  const engine = await serve({
    home,
    log: () => {},
    tools: { spawn, locate: (program) => program, platform: "darwin", arch: "arm64" },
  });
  try {
    const client = clientOn(enginePaths(home));
    const token = readFileSync(enginePaths(home).token, "utf8");
    const films = async () =>
      (await client.tools({ again: true })).tools.find((t) => t.id === "film-tools") as Tool;

    // With no shared folder a film is made as before.
    const before = await client.newFilm({ slug: "before", root });
    assert.ok(!existsSync(join(before.dir, "node_modules")));

    write(join(libraries, "left-over"), "of an install that was cut off");
    const url = `http://127.0.0.1:${engine.pagePort}/room/v0/tools/film-tools/install?token=${token}`;
    const headers = { origin: "framevise-room://app" };
    assert.equal((await fetch(url, { method: "POST", headers, body: "{}" })).status, 200);
    while ((await films()).state === "installing") await new Promise((r) => setTimeout(r, 5));
    assert.equal((await films()).state, "ready");
    assert.deepEqual(ran[0]?.slice(0, 4), ["npm", "install", "--prefix", libraries]);
    assert.equal(ran[0]?.filter((word) => /@\d/.test(word)).length, 6);

    const after = await client.newFilm({ slug: "after", root });
    const own = join(after.dir, "node_modules/three/build/index.js");
    const shared = join(libraries, "node_modules/three/build/index.js");
    assert.equal(statSync(own).nlink, 1, "no hard link");
    writeFileSync(own, "changed in the film");
    assert.equal(readFileSync(shared, "utf8"), "three");

    installed(libraries, { ...listed, three: "0.1.0" });
    const old = await films();
    assert.deepEqual(
      [old.state, old.why],
      ["missing", "three is 0.1.0 there, and 0.188.0 is wanted."],
    );
    const other = await client.newFilm({ slug: "other", root });
    assert.ok(!existsSync(join(other.dir, "node_modules")), "only when all six are right");

    installed(libraries);
    rmSync(join(libraries, "node_modules/.package-lock.json"));
    assert.equal((await films()).state, "missing");
  } finally {
    await engine.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
