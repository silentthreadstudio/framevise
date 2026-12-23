/** A home whose socket path the system cannot reach: `serve` stops and says so before ready. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SOCKET_PATH_MAX } from "../../src/client/http.ts";
import { clientOn, enginePaths } from "../../src/client/index.ts";
import { homeOfSocketBytes } from "../client/long-home.ts";
import { serve, stop, withHome } from "./helpers.ts";

describe("the engine's socket path", () => {
  test("at the limit the engine serves and is reached", { timeout: 30_000 }, async () => {
    await withHome(async ({ root }) => {
      const home = homeOfSocketBytes(root, SOCKET_PATH_MAX);
      const engine = await serve(home);
      try {
        assert.equal(engine.outcome, "ready", engine.stderr);
        assert.equal((await clientOn(enginePaths(home)).info()).pid, engine.pid);
      } finally {
        await stop(engine);
      }
    });
  });

  test("past the limit, counted in bytes, serve exits 1 with one sentence", {
    timeout: 30_000,
  }, async () => {
    await withHome(async ({ root }) => {
      const home = homeOfSocketBytes(root, SOCKET_PATH_MAX + 2);
      // Fewer characters than the limit's bytes would allow: an accent takes two.
      assert.ok(enginePaths(home).socket.length <= SOCKET_PATH_MAX);
      const engine = await serve(home);
      try {
        assert.equal(engine.outcome, 1, engine.stderr);
        assert.match(
          engine.stderr,
          /^framevise engine: .*too long.* by 2 bytes.*set FRAMEVISE_HOME to a shorter folder.*\n$/,
        );
      } finally {
        await stop(engine);
      }
    });
  });
});
