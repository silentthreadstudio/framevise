import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { generate } from "../src/index.ts";
import { profiles } from "./helpers.ts";

const hasClaude = spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

/**
 * `claude plugin validate --strict` on the generated `.claude/agents` and `.claude/skills`. Skipped
 * where Claude Code is not installed, as in CI without it.
 */
test("claude plugin validate --strict is clean on the Claude output", {
  skip: hasClaude ? false : "claude is not on the PATH",
  timeout: 60_000,
}, () => {
  const root = mkdtempSync(join(tmpdir(), "fv-hosts-"));
  try {
    for (const w of generate("claude", profiles.linkedHook)) {
      if (w.kind !== "file") continue;
      mkdirSync(dirname(join(root, w.path)), { recursive: true });
      writeFileSync(join(root, w.path), w.content);
    }
    for (const dir of [".claude/agents", ".claude/skills"]) {
      const run = spawnSync("claude", ["plugin", "validate", "--strict", join(root, dir)], {
        encoding: "utf8",
      });
      assert.equal(run.status, 0, `${dir}:\n${run.stdout}${run.stderr}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
