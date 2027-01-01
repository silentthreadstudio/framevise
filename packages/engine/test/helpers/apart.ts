/**
 * Runs code in a process of its own. Work that grows with the square of its input, or never returns,
 * holds the thread it runs on, so the test beside it can neither end it nor say so: here the process
 * is ended just before the runner's limit, and nothing else of the time it took is looked at.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const LIMIT_MS = 50_000;

/** What `code`, a module that reads `input` as JSON from `process.env.INPUT`, writes. */
export function apart(code: string, input: unknown = {}): string {
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, INPUT: JSON.stringify(input) },
    encoding: "utf8",
    timeout: LIMIT_MS,
  });
  assert.equal(run.status, 0, `it did not end: ${run.signal} ${run.stderr}`);
  return run.stdout;
}
