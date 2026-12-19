/**
 * `framevise engine serve` compiled with `bun build --compile`: the binary starts, answers on its
 * socket, refuses a second engine on the same home, and stops on SIGTERM. Runs under Bun, which
 * does the compiling.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { describe, test } from "node:test";
import { connect } from "../../src/client/index.ts";
import { readLock, stopEngine, withHome } from "./helpers.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

function run(
  argv: string[],
  timeout: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; stderr: string }> {
  const [command = "", ...args] = argv;
  return new Promise((resolve) => {
    execFile(command, args, { timeout, env }, (error, _stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : -1) : 0;
      resolve({ code, stderr: String(stderr) });
    });
  });
}

describe("compiled engine binary", () => {
  test(
    "starts and answers",
    {
      timeout: 120_000,
      skip: process.versions.bun ? false : "bun build --compile runs under Bun",
    },
    () =>
      withHome(async ({ root, home, film }) => {
        const binary = join(root, "framevise-engine");
        const built = await run(
          [process.execPath, "build", "--compile", MAIN, "--outfile", binary],
          100_000,
        );
        assert.equal(built.code, 0, built.stderr);

        const client = await connect({ home, engine: [binary, "serve"] });
        const info = await client.info();
        assert.equal(info.protocol, 0);
        assert.equal(readLock(home)?.pid, info.pid);
        assert.equal((await client.next({ film }))?.step, "research");

        const second = await run([binary, "serve"], 10_000, {
          ...process.env,
          FRAMEVISE_HOME: home,
        });
        assert.equal(second.code, 1);
        assert.match(second.stderr, /already running/);

        assert.equal((await run([binary], 10_000)).code, 2);
        await stopEngine(home);
        assert.equal(readLock(home), undefined);
      }),
  );
});
