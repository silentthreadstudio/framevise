import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { generate, type Profile } from "../src/index.ts";
import { everyProfile, STEPS } from "./helpers.ts";

const hasClaude = spawnSync("claude", ["--version"], { encoding: "utf8" }).status === 0;

/** Writes the Claude plan for a profile into a temp folder and validates agents and skills. */
function validate(profile: Profile): void {
  const root = mkdtempSync(join(tmpdir(), "fv-hosts-"));
  try {
    for (const w of generate("claude", profile, STEPS)) {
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
}

/**
 * `claude plugin validate --strict` on the generated `.claude/agents` and `.claude/skills`, for
 * every profile. Skipped where Claude Code is not installed, as in CI without it. The validator
 * misses bad colours and unknown keys; `claude-frontmatter.test.ts` checks those.
 */
describe("claude plugin validate --strict is clean on the Claude output", () => {
  for (const [name, profile] of Object.entries(everyProfile)) {
    test(name, { skip: hasClaude ? false : "claude is not on the PATH", timeout: 60_000 }, () =>
      validate(profile),
    );
  }
});
