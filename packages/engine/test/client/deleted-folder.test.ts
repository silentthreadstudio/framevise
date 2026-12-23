/**
 * `connect()` from a folder that was deleted under the caller: with the folder shut the engine
 * starts all the same, and otherwise the call is refused, since what a `.env` there named is
 * unknown. Neither leaves the claim to start the engine behind.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { enginePaths, RUN_FLAGS } from "../../src/client/index.ts";
import { runMs, startMs, test } from "../helpers/spawning.ts";

const CLIENT = pathToFileURL(join(import.meta.dirname, "..", "..", "src", "client", "index.ts"));

/** Connects from a deleted folder, with an engine that leaves `started` in its home and exits. */
function connectFromDeleted(t: TestContext, flags: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), "fv-gone-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const gone = join(root, "gone");
  mkdirSync(gone);
  const engine = join(root, "engine.mjs");
  writeFileSync(
    engine,
    'import { writeFileSync } from "node:fs";\nwriteFileSync("started", "");\n',
  );
  const script = join(root, "client.mjs");
  writeFileSync(
    script,
    `import { rmdirSync } from "node:fs";\n` +
      `import { connect } from ${JSON.stringify(CLIENT.href)};\n` +
      `rmdirSync(${JSON.stringify(gone)});\n` +
      `await connect({ startTimeoutMs: ${startMs()}, engine: [process.execPath, ${JSON.stringify(engine)}] })\n` +
      "  .catch((e) => console.log(e.message));\n",
  );
  const said = execFileSync(process.execPath, [...flags, script], {
    cwd: gone,
    env: { PATH: process.env.PATH, HOME: root, FRAMEVISE_HOME: home },
    encoding: "utf8",
    timeout: runMs(),
  });
  const claimed = existsSync(enginePaths(home).starting);
  return { said, claimed, started: existsSync(join(home, "started")) };
}

describe("connect from a deleted folder", {
  skip: process.versions.bun ? false : "only Bun loads a .env",
}, () => {
  test("starts the engine when the folder is shut", { timeout: 60_000 }, (t) => {
    const { said, claimed, started } = connectFromDeleted(t, RUN_FLAGS);

    assert.equal(started, true, said);
    assert.equal(claimed, false, "the claim was left behind");
  });

  test("is refused without the flags, leaving no claim", { timeout: 60_000 }, (t) => {
    const { said, claimed, started } = connectFromDeleted(t, []);

    assert.match(said, /ENOENT/);
    assert.equal(started, false);
    assert.equal(claimed, false, "the claim was left behind");
  });
});
