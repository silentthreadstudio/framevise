/**
 * The engine home deleted by hand while its engine runs (DEBT-171): a second engine starts there,
 * and the first one, when it stops, leaves every file of the second in place.
 */
import assert from "node:assert/strict";
import { lstatSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { describe } from "node:test";
import { clientOn, type EnginePaths, enginePaths } from "../../src/client/index.ts";
import { test } from "../helpers/spawning.ts";
import { type Serve, serve, stop, withHome } from "./helpers.ts";

/** Which file stands at each of the second engine's paths, the journal's log among them. */
function files(paths: EnginePaths): string[] {
  return [paths.socket, paths.token, paths.lock, paths.journal, `${paths.journal}-wal`].map(
    (path) => {
      const at = lstatSync(path, { throwIfNoEntry: false });
      return `${path} ${at ? at.ino : "missing"}`;
    },
  );
}

/** Starts an engine, lets `lose` delete from its home, starts a second one and stops the first. */
async function replaced(home: string, lose: (paths: EnginePaths) => void): Promise<void> {
  assert.ok(home.startsWith(tmpdir()), `not a throwaway home: ${home}`);
  const paths = enginePaths(home);
  const engines: Serve[] = [];
  const start = async () => {
    const engine = await serve(home);
    engines.push(engine);
    assert.equal(engine.outcome, "ready", engine.stderr);
    return engine;
  };
  try {
    const first = await start();
    lose(paths);
    const second = await start();
    const before = files(paths);

    await stop(first);

    assert.equal(await first.exited, 0, first.stderr);
    assert.deepEqual(files(paths), before);
    assert.equal((await clientOn(paths).info()).pid, second.pid);
    await stop(second);
    // Its own files are still its to remove.
    for (const path of [paths.socket, paths.token, paths.lock]) {
      assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined, path);
    }
  } finally {
    await Promise.all(engines.map(stop));
  }
}

describe("a stopping engine removes only what it wrote", () => {
  test("after the home is deleted and a second engine starts there", {
    timeout: 60_000,
  }, async () => {
    await withHome(({ home }) =>
      replaced(home, () => rmSync(home, { recursive: true, force: true })),
    );
  });

  test("after only the journal is deleted, so the second writes over its lock", {
    timeout: 60_000,
  }, async () => {
    await withHome(({ home }) =>
      replaced(home, ({ journal }) => {
        for (const end of ["", "-wal"]) rmSync(`${journal}${end}`, { force: true });
      }),
    );
  });
});
