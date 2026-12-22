/**
 * `test` for the files whose tests start processes. Bun's default limit is 5 s, and one start of
 * `framevise`, or of a fake host written a moment before, takes seconds on a busy machine: a test
 * making ten of them ran over. A test that runs over goes on in the background while Bun kills the
 * program it waits on, so its failed assertion lands in the next test or file.
 */
import { test as nodeTest } from "node:test";

/** The limit each such test states: seconds for each of the dozen or so starts the longest makes. */
const LIMIT_MS = 60_000;

export function test(name: string, fn: () => void | Promise<void>): void {
  nodeTest(name, { timeout: LIMIT_MS }, fn);
}
