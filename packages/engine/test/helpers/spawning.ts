/**
 * The limits of the suites that start programs or engines, stated once, as
 * `packages/cli/test/spawning.ts` does for the command's tests. Bun's default limit is 5 s, and one
 * start takes seconds on a busy machine; a test that runs over goes on in the background, so its
 * failure lands in the next one. Media suites take `test` from `deadline.ts` instead.
 */
import { test as nodeTest, type TestContext, type TestOptions } from "node:test";

/** A test's limit unless it states a longer one. */
export const TEST_MS = 60_000;
/** A program a test runs to its end. */
export const RUN_MS = 50_000;
/** An engine a test starts, until it answers. */
export const START_MS = 40_000;
/** A state a test waits for. */
export const WAIT_MS = 30_000;

type TestFn = (t: TestContext) => void | Promise<void>;

export function test(name: string, fn: TestFn): void;
export function test(name: string, options: TestOptions, fn: TestFn): void;
export function test(name: string, ...args: [TestFn] | [TestOptions, TestFn]): void {
  const [options, fn] = args.length === 1 ? [{}, args[0]] : args;
  nodeTest(name, { timeout: TEST_MS, ...options }, fn);
}

/** Waits for `ready`, the sign of a state, and fails naming `what` if it never comes. */
export async function until(ready: () => boolean, what: string): Promise<void> {
  const late = performance.now() + WAIT_MS;
  while (!ready()) {
    if (performance.now() > late) throw new Error(`never happened: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * The answer of a request that says `pending` while its work runs, asked again until it says
 * otherwise, as the command does. On a busy machine one ask can end before the work has.
 */
export async function settled<R extends { status: string }>(ask: () => Promise<R>): Promise<R> {
  let response = await ask();
  while (response.status === "pending") response = await ask();
  return response;
}
