/**
 * What a test knows of its own end. Both `test` helpers run their body inside `inLimits`, so a
 * wait made anywhere in it ends before the test's limit, and fails by its own name, and what the
 * test started is stopped when the test ends, also when its body never returns.
 */
import { AsyncLocalStorage } from "node:async_hooks";

/** How long before a test's limit its waits end: time to stop what it started and to report. */
export const MARGIN_MS = 5_000;

/** The longest delay `setTimeout` keeps: a longer one (Infinity too) fires after 1 ms instead. */
const MAX_DELAY = 2 ** 31 - 1;

interface Scope {
  /** When its waits end, on `performance.now()`'s clock. */
  end: number;
  /** Aborted at `end`, or when the test ends if that is sooner. */
  over: AbortController;
  stops: (() => Promise<unknown>)[];
}

const scopes = new AsyncLocalStorage<Scope>();

/** `ms`, cut to what the running test has left; `ms` outside a test or in one with no limit. */
export function within(ms: number): number {
  const end = scopes.getStore()?.end ?? Number.POSITIVE_INFINITY;
  return Math.max(1, Math.floor(Math.min(ms, end - performance.now())));
}

/** Aborted once the running test is over or about to run out of time; undefined outside one. */
export const testOver = (): AbortSignal | undefined => scopes.getStore()?.over.signal;

/** Has `stop` run when the running test ends; at once if it already has. */
export function onEnd(stop: () => Promise<unknown>): void {
  const scope = scopes.getStore();
  if (!scope) return;
  if (scope.over.signal.aborted) void stop().catch(() => {});
  else scope.stops.push(stop);
}

/** Runs the body of a test whose limit is `timeout`. */
export async function inLimits<T>(timeout: number, body: () => T | Promise<T>): Promise<T> {
  const ms = timeout - Math.min(MARGIN_MS, timeout / 2);
  const scope: Scope = { end: performance.now() + ms, over: new AbortController(), stops: [] };
  let stopped: Promise<void> | undefined;
  const stop = () => {
    stopped ??= (async () => {
      for (const one of scope.stops.splice(0).reverse()) await one();
    })();
    return stopped;
  };
  scope.over.signal.addEventListener("abort", () => void stop().catch(() => {}), { once: true });
  const ran = new Error(`the test ran out of time: ${ms} of its ${timeout} ms`);
  const clock =
    Number.isFinite(ms) && ms <= MAX_DELAY
      ? setTimeout(() => scope.over.abort(ran), ms)
      : undefined;
  clock?.unref();
  try {
    return await scopes.run(scope, async () => await body());
  } finally {
    clearTimeout(clock);
    scope.over.abort(new Error("the test ended"));
    await stop();
  }
}
