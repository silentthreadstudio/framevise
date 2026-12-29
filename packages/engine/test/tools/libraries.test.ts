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

const parts = TOOLS.find((t) => t.id === "film-tools")?.parts ?? [];

function write(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** What npm would leave under the prefix; `versions` puts another one in place of the listed. */
function installed(prefix: string, versions: Record<string, string> = {}) {
  const modules = join(prefix, "node_modules");
  for (const { name, version } of parts) {
    const found = versions[name] ?? version;
    write(join(modules, name, "package.json"), JSON.stringify({ version: found }));
    write(join(modules, name, "build/index.js"), name);
  }
  write(join(modules, ".package-lock.json"), "{}");
}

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
      assert.ok(!existsSync(join(libraries, "left-over")), "the folder is emptied first");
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

    installed(libraries, { three: "0.1.0" });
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
