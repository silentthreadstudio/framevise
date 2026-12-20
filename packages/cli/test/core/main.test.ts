/**
 * The binary's own shell: the commands it lists come from its table, not from the folders on
 * disk.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { framevise, withRig } from "./helpers.ts";

const SRC = join(import.meta.dirname, "..", "..", "src");
const COMMANDS = "gate|import|install|next|status|submit|uninstall|update";

test("a commands folder with no index.ts never shows in usage", () =>
  withRig(async ({ home, film }) => {
    const stray = mkdtempSync(join(SRC, "commands", "stray-"));
    try {
      const run = await framevise([], film, home);
      assert.equal(run.code, 2, run.stdout);
      const { message } = run.json as { message: string };
      assert.equal(message, `no command: framevise <${COMMANDS}> …`);
    } finally {
      rmSync(stray, { recursive: true, force: true });
    }
  }));
