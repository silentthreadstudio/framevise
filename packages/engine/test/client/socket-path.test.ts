/** A command on a home whose socket path the system cannot reach says so, and starts nothing. */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { SOCKET_PATH_MAX } from "../../src/client/http.ts";
import { connect, enginePaths } from "../../src/client/index.ts";
import { test } from "../helpers/spawning.ts";
import { homeOfSocketBytes } from "./long-home.ts";

describe("a socket path too long to reach", () => {
  test("is named to the client in place of a connect error", async () => {
    const root = mkdtempSync(join(tmpdir(), "fv-long-"));
    try {
      const home = homeOfSocketBytes(root, SOCKET_PATH_MAX + 1);

      await assert.rejects(connect({ home }), {
        name: "SocketPathError",
        message: /too long.* by 1 byte:.*set FRAMEVISE_HOME to a shorter folder/,
      });

      assert.equal(existsSync(enginePaths(home).log), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
