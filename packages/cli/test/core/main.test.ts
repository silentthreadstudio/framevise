/**
 * The binary's own shell: the commands it lists come from its table, not from the folders on
 * disk, and a reader that closes stdout early never turns a refusal into a crash.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COMMANDS } from "../../src/main.ts";
import { framevise, withRig } from "./helpers.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const LISTED = "gate|import|install|next|status|submit|uninstall|update";

/** The child events used here (the ChildProcess typings miss them under this setup). */
interface ChildEvents {
  once(event: "close", listener: (code: number | null) => void): void;
}

test("the command table names every commands folder holding an index.ts, and no other", () => {
  const folders = readdirSync(join(SRC, "commands"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(SRC, "commands", name, "index.ts")));
  const table = Object.keys(COMMANDS);
  assert.deepEqual(
    folders.filter((name) => !table.includes(name)),
    [],
    "command folders missing from COMMANDS",
  );
  assert.deepEqual(
    table.filter((name) => !folders.includes(name)),
    [],
    "COMMANDS entries with no command folder",
  );
});

test("a commands folder with no index.ts never shows in usage", () =>
  withRig(async ({ home, film }) => {
    const stray = mkdtempSync(join(SRC, "commands", "stray-"));
    try {
      const run = await framevise([], film, home);
      assert.equal(run.code, 2, run.stdout);
      const { message } = run.json as { message: string };
      assert.equal(message, `no command: framevise <${LISTED}> …`);
    } finally {
      rmSync(stray, { recursive: true, force: true });
    }
  }));

test("a usage error into an early-closed stdout exits 2 with no stack trace", () =>
  withRig(async ({ home, film }) => {
    const env: NodeJS.ProcessEnv = { ...process.env, FRAMEVISE_HOME: home };
    delete env.FRAMEVISE_ENGINE;
    const child = spawn(process.execPath, [join(SRC, "main.ts"), "frobnicate", "--json"], {
      cwd: film,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.destroy();
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const events = child as unknown as ChildEvents;
    const code = await new Promise<number | null>((resolve) => events.once("close", resolve));
    assert.equal(code, 2, stderr);
    assert.equal(stderr, "");
  }));
