/**
 * The film libraries: installed once into the home, and copied into each new film. They come from a
 * server of the test, and no npm runs.
 */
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
import { TOOLS, type Tool, type ToolEntry } from "@framevise/spec";
import { serve } from "../../src/api/index.ts";
import { clientOn } from "../../src/client/index.ts";
import { enginePaths, librariesFolder } from "../../src/client/paths.ts";
import type { Exit, Spawn } from "../../src/jobs/proc/index.ts";
import { createTools } from "../../src/tools/index.ts";
import { type Maker, maker } from "./maker.ts";

const parts = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];
const listed = Object.fromEntries(parts.map(({ name, version }) => [name, version]));

function write(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** What npm leaves under the prefix of `these`, beside what is there. */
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

/** The list with the six libraries as `server` gives them out, and what one of them needs. */
function listOf(server: Maker): ToolEntry[] {
  const packed = (name: string, version: string, part = name) =>
    server.file(
      name,
      {
        "package/package.json": JSON.stringify({ version }),
        "package/build/index.js": name,
      },
      { to: `node_modules/${name}`, strip: 1, part },
    );
  const files = [
    ...parts.map(({ name, version }) => packed(name, version)),
    packed("earcut", "3.0.0", "pixi.js"),
  ];
  return TOOLS.map((entry) => {
    if (entry.id !== "film-tools" || !entry.darwin?.fetch) return entry;
    return { ...entry, darwin: { ...entry.darwin, fetch: { ...entry.darwin.fetch, files } } };
  });
}

/** Runs nothing: a look at the other tools finds each there. */
const spawn: Spawn = () => {
  const exited = Promise.resolve<Exit>({ code: 0, signal: null, stderr: "" });
  return { pid: 1, exited, kill: () => true };
};

/** The engine's tools over a server that gives the libraries out. */
async function over(
  use: (at: {
    libraries: string;
    server: Maker;
    films: () => Promise<Tool>;
    press: () => Promise<Tool>;
    again: () => ReturnType<typeof createTools>;
  }) => Promise<void>,
) {
  const home = mkdtempSync(join(tmpdir(), "fv-libs-"));
  const server = await maker();
  const list = listOf(server);
  const again = () =>
    createTools({
      ...{ spawn, home, audio: join(home, "audio"), locate: (program: string) => program, list },
      ...{ platform: "darwin", arch: "arm64", person: home },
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
    await use({ libraries: librariesFolder(home), server, films, press, again });
  } finally {
    await tools.close();
    server.close();
    rmSync(home, { recursive: true, force: true });
  }
}

/** The libraries that a command for npm names, with their versions. */
const named = (tool: Tool) =>
  Object.fromEntries(
    (tool.command?.split(" ") ?? []).flatMap((word) => {
      const [, name = "", version = ""] = /^(.+)@(\d[^@]*)$/.exec(word) ?? [];
      return name ? [[name, version]] : [];
    }),
  );

const states = (tool: Tool) => tool.parts?.map(({ state }) => state);
const only = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, listed[name] ?? ""]));

test("with none there all six are missing, fetched by a press, and named for npm", () =>
  over(async ({ libraries, server, films, press }) => {
    const tool = await films();
    assert.deepEqual([tool.state, tool.why], ["missing", undefined]);
    assert.deepEqual(states(tool), Array(6).fill("missing"));
    assert.deepEqual(named(tool), listed);
    assert.equal(tool.install?.runs, "framevise tools install film-tools");
    assert.equal(tool.fetch?.to, libraries);

    assert.equal((await press()).state, "ready");

    assert.deepEqual(server.asked.sort(), [...Object.keys(listed), "earcut"].sort());
    assert.ok(existsSync(join(libraries, "node_modules/earcut/package.json")));
    // What npm reads, so that a later command of his own adds to it and takes nothing out.
    const project = JSON.parse(readFileSync(join(libraries, "package.json"), "utf8"));
    assert.deepEqual(project.dependencies, listed);
  }));

test("with some there only the missing ones are named and fetched, and the rest is untouched", () =>
  over(async ({ libraries, server, films, press }) => {
    installed(libraries, only("three", "pixi.js", "animejs", "opentype.js"));
    const own = join(libraries, "node_modules/three/build/index.js");
    writeFileSync(own, "as it was");
    const tool = await films();
    assert.deepEqual([tool.state, tool.why], ["missing", "2 of 6 are not there."]);
    assert.deepEqual(states(tool), [...Array(4).fill("ready"), "missing", "missing"]);
    const missing = only("@dimforge/rapier2d-deterministic-compat", "@lottiefiles/dotlottie-web");
    assert.deepEqual(named(tool), missing);
    const after = await press();
    assert.deepEqual([after.state, states(after)], ["ready", Array(6).fill("ready")]);
    assert.deepEqual(server.asked.sort(), Object.keys(missing).sort());
    assert.equal(readFileSync(own, "utf8"), "as it was");
    for (const left of ["before", "partial", "by"]) assert.ok(!existsSync(`${libraries}.${left}`));
  }));

test("one in another version is told as that, and replaced only by a press", () =>
  over(async ({ libraries, server, films, press }) => {
    installed(libraries, { ...listed, three: "0.1.0" });
    const old = await films();
    assert.deepEqual(
      [old.state, old.why, old.parts?.[0]?.state, old.parts?.[0]?.found],
      ["missing", "three is 0.1.0 there, and 0.188.0 is wanted.", "other", "0.1.0"],
    );
    assert.deepEqual(server.asked, []);
    assert.equal((await press()).state, "ready");
    assert.deepEqual(server.asked, ["three"]);
  }));

test("an install that fails halfway leaves what was there before, and says why", () =>
  over(async ({ libraries, server, press }) => {
    installed(libraries, only("three", "pixi.js"));
    const last = { name: "@lottiefiles/dotlottie-web" };
    server.instead(last, (response, body) => response.end(Buffer.alloc(body.length)));
    const failed = await press();
    assert.equal(failed.state, "failed");
    assert.match(String(failed.why), /its sum is another one\), so nothing was installed\.$/);
    assert.deepEqual(states(failed), ["ready", "ready", ...Array(4).fill("missing")]);
    assert.ok(!existsSync(join(libraries, "node_modules/animejs")));
  }));

test("what an engine left behind in the middle of an install is put back by the next one", () =>
  over(async ({ libraries, films, again }) => {
    installed(`${libraries}.before`, only("three"));
    write(join(libraries, "node_modules/half/package.json"), "{");
    await again().close();
    assert.equal(states(await films())?.[0], "ready");
    assert.ok(!existsSync(join(libraries, "node_modules/half")));
  }));

test("while a terminal installs, the engine neither installs nor puts anything back", () =>
  over(async ({ libraries, server, films, press, again }) => {
    installed(libraries, only("three", "pixi.js"));
    installed(`${libraries}.before`, only("three"));
    // The process that started this one runs, and is not this one.
    writeFileSync(`${libraries}.by`, String(process.ppid));
    await again().close();
    assert.deepEqual(states(await films())?.slice(0, 2), ["ready", "ready"]);
    const refused = await press();
    assert.equal(refused.state, "failed");
    assert.match(String(refused.why), /in another window/);
    assert.deepEqual(server.asked, []);
    assert.ok(existsSync(`${libraries}.before`) && existsSync(`${libraries}.by`));
  }));

test("one press installs the six into the home, and each new film gets its own copy", async () => {
  const root = mkdtempSync(join(tmpdir(), "fv-libs-"));
  const home = join(root, "home");
  const libraries = librariesFolder(home);
  const server = await maker();
  const engine = await serve({
    home,
    log: () => {},
    tools: {
      ...{ spawn, locate: (program: string) => program, list: listOf(server) },
      ...{ platform: "darwin", arch: "arm64", person: home },
    },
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
    assert.equal(server.asked.length, 7);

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
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
});
