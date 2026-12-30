/**
 * The one compiled program, run as on a computer without the source, Bun or Node: in a folder with
 * the files that are shipped beside it, with an empty environment and an empty engine home. It
 * starts itself as its engine, and lays its audio tools out in that home. Runs under Bun, which
 * does the compiling.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe } from "node:test";
import { COMPILE_FLAGS, SHIPPED, VERSION } from "../../src/client/index.ts";
import { within } from "../helpers/limits.ts";
import { test } from "../helpers/spawning.ts";
import { readLock, stopAtEnd, stopEngine } from "./helpers.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");

/** Called with `serve` it is the engine, else a command that asks its engine who it is. */
const PROGRAM = `
if (process.argv[2] === "serve") await import(${JSON.stringify(join(SRC, "main.ts"))});
else {
  const { audioTools, BUILT, connect, engineHome, SHIPPED } = await import(
    ${JSON.stringify(join(SRC, "client", "index.ts"))}
  );
  const client = await connect({ startTimeoutMs: 40_000, onOther: () => {} });
  const { version, pid } = await client.info();
  const audio = audioTools(engineHome());
  console.log(JSON.stringify({ version, pid, built: BUILT, shipped: SHIPPED, audio }));
}
`;

/** What a program printed; rejects with all it said when it ends badly. */
function run(argv: string[], env: NodeJS.ProcessEnv, cwd: string): Promise<string> {
  const [command = "", ...args] = argv;
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: within(100_000), env, cwd }, (error, stdout, stderr) =>
      error ? reject(new Error(`${error.message}${stdout}${stderr}`)) : resolve(String(stdout)),
    );
  });
}

const everything = (root: string) =>
  readdirSync(root, { recursive: true, encoding: "utf8" }).sort();

describe("the compiled program outside a checkout", () => {
  test("starts itself as its engine with an empty environment", {
    timeout: 180_000,
    skip: process.versions.bun ? false : "bun build --compile runs under Bun",
  }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "fv-built-")));
    const home = join(root, "home");
    stopAtEnd(home);
    try {
      const shipped = join(root, "framevise");
      const program = join(shipped, "bin", "framevise");
      const audio = join(shipped, "workers", "audio");
      const own = (path: string) => !/\/(\.venv|__pycache__|\.pytest_cache)$/.test(path);
      cpSync(join(SHIPPED, "steps"), join(shipped, "steps"), { recursive: true });
      cpSync(join(SHIPPED, "workers", "audio"), audio, { recursive: true, filter: own });
      mkdirSync(home);
      writeFileSync(join(root, "program.ts"), PROGRAM);
      // From the checkout, as it is packed: elsewhere Bun notes each module by its whole path.
      const build = ["build", "--compile", ...COMPILE_FLAGS, join(root, "program.ts")];
      await run([process.execPath, ...build, "--outfile", program], process.env, SHIPPED);
      const before = everything(shipped);
      // As the command is linked into a folder of the PATH.
      const link = join(root, "link");
      symlinkSync(program, link);
      const command = async () =>
        JSON.parse(await run([link], { FRAMEVISE_HOME: home }, root)) as Record<string, unknown>;

      const first = await command();

      const laidOut = join(home, "audio");
      assert.deepEqual(first, {
        ...{ version: VERSION, pid: readLock(home)?.pid, built: true },
        ...{ shipped, audio: laidOut },
      });
      assert.deepEqual(everything(laidOut), everything(audio));
      assert.deepEqual(everything(shipped), before, "something was written beside the program");
      assert.equal(readFileSync(program).includes(SHIPPED), false, "it names the checkout");

      // The next command finds the same engine; the next version brings its own tools.
      assert.equal((await command()).pid, first.pid);
      await stopEngine(home);
      writeFileSync(join(audio, "fv_audio", "mix.py"), "the next version");
      assert.notEqual((await command()).pid, first.pid);
      assert.equal(readFileSync(join(laidOut, "fv_audio", "mix.py"), "utf8"), "the next version");
    } finally {
      await stopEngine(home);
      rmSync(root, { recursive: true, force: true });
    }
  });
});
