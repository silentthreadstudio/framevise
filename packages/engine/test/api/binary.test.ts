/**
 * The engine compiled with `bun build --compile` and `COMPILE_FLAGS`: the binary starts, answers on
 * its socket, refuses a second engine on the same home, runs nothing of the folder it is started
 * in, and stops on SIGTERM. Runs under Bun, which does the compiling.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe } from "node:test";
import { COMPILE_FLAGS } from "../../src/client/index.ts";
import { within } from "../helpers/limits.ts";
import { runMs, test } from "../helpers/spawning.ts";
import { reach, readLock, stopEngine, withHome } from "./helpers.ts";

const MAIN = join(import.meta.dirname, "..", "..", "src", "main.ts");

function run(
  argv: string[],
  timeout: number,
  env: NodeJS.ProcessEnv = process.env,
  cwd?: string,
): Promise<{ code: number; stderr: string }> {
  const [command = "", ...args] = argv;
  return new Promise((resolve) => {
    execFile(command, args, { timeout, env, cwd }, (error, _stdout, stderr) => {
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
          [process.execPath, "build", "--compile", ...COMPILE_FLAGS, MAIN, "--outfile", binary],
          within(100_000),
        );
        assert.equal(built.code, 0, built.stderr);

        const client = await reach({ home, engine: [binary, "serve"] });
        const info = await client.info();
        assert.equal(info.protocol, 0);
        assert.equal(readLock(home)?.pid, info.pid);
        assert.equal((await client.next({ film }))?.step, "research");

        // Started in a film folder whose files would run code and name a key.
        writeFileSync(join(film, ".env"), "ELEVENLABS_API_KEY=sk_FAKEFILM0123456789\n");
        writeFileSync(join(film, "bunfig.toml"), 'preload = ["./preload.ts"]\n');
        writeFileSync(join(film, "preload.ts"), 'require("fs").writeFileSync("ran", "");\n');
        const second = await run(
          [binary, "serve"],
          runMs(),
          { ...process.env, FRAMEVISE_HOME: home },
          film,
        );
        assert.equal(second.code, 1);
        assert.match(second.stderr, /already running/);
        assert.equal(existsSync(join(film, "ran")), false, "the folder's preload ran");

        assert.equal((await run([binary], runMs())).code, 2);
        await stopEngine(home);
        assert.equal(readLock(home), undefined);
      }),
  );
});
