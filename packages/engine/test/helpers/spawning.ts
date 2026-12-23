/**
 * The limits of the suites that start programs or engines, stated once, as
 * `packages/cli/test/spawning.ts` does for the command's tests. Bun's default limit is 5 s, and one
 * start takes seconds on a busy machine; a test that runs over goes on in the background, so its
 * failure lands in the next one. Media suites take `test` from `deadline.ts` instead.
 */
import { test as nodeTest, type TestContext, type TestOptions } from "node:test";
import { inLimits, testOver, within } from "./limits.ts";

/** A test's limit unless it states a longer one. */
export const TEST_MS = 60_000;

// The inner limits, each cut to what the running test has left (`limits.ts`).

/** A program a test runs to its end. */
export const runMs = () => within(50_000);
/** An engine a test starts, until it answers. */
export const startMs = () => within(40_000);
/** A state a test waits for. */
export const waitMs = () => within(30_000);

type TestFn = (t: TestContext) => void | Promise<void>;

export function test(name: string, fn: TestFn): void;
export function test(name: string, options: TestOptions, fn: TestFn): void;
export function test(name: string, ...args: [TestFn] | [TestOptions, TestFn]): void {
  const [options, fn] = args.length === 1 ? [{}, args[0]] : args;
  const timeout = options.timeout ?? TEST_MS;
  nodeTest(name, { ...options, timeout }, (t) => inLimits(timeout, () => fn(t)));
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 10));

/** Waits for `ready`, the sign of a state, and fails naming `what` if it never comes. */
export async function until(ready: () => boolean, what: string): Promise<void> {
  const late = performance.now() + waitMs();
  while (!ready()) {
    if (performance.now() > late || testOver()?.aborted) {
      throw new Error(`never happened: ${what}`);
    }
    await pause();
  }
}

/** How long an answer may stay `pending`. */
const SETTLE_MS = 100_000;

/**
 * The answer of a request that says `pending` while its work runs, asked again until it says
 * otherwise, as the command does. On a busy machine one ask can end before the work has. Fails
 * with the last answer once `SETTLE_MS` or the test's time is up, and asks no more.
 */
export async function settled<R extends { status: string }>(ask: () => Promise<R>): Promise<R> {
  const ms = within(SETTLE_MS);
  const late = AbortSignal.timeout(ms);
  const over = testOver();
  const stop = over ? AbortSignal.any([over, late]) : late;
  const began = performance.now();
  let last: R | undefined;
  let end = () => {};
  const stopped = new Promise<never>((_, reject) => {
    end = () => {
      const s = ((performance.now() - began) / 1000).toFixed(1);
      reject(new Error(`still pending after ${s} s: ${JSON.stringify(last) ?? "no answer yet"}`));
    };
    stop.addEventListener("abort", end, { once: true });
    if (stop.aborted) end();
  });
  // The timeout's own timer does not hold the runtime open while an ask hangs.
  const held = setTimeout(() => {}, ms);
  const asked = async () => {
    for (;;) {
      last = await ask();
      if (last.status !== "pending" || stop.aborted) return last;
      // An ask that answers at once would otherwise never let a timer fire.
      await pause();
    }
  };
  try {
    return await Promise.race([asked(), stopped]);
  } finally {
    clearTimeout(held);
    stop.removeEventListener("abort", end);
  }
}
