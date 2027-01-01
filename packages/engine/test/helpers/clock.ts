/**
 * A clock that the test moves, for what an engine served in this process does after a while. `Date`,
 * `setTimeout` and `setInterval` stand still until `pass`, so a while is over exactly when the test
 * says so, on a machine of any speed. What is not a while (a request, a file, a program) goes on by
 * itself, and is waited for with `once`. The clock starts an hour ahead, so that no file written
 * meanwhile is newer than its now.
 */
import { mock } from "node:test";
import { testOver } from "./limits.ts";
import { waitMs } from "./spawning.ts";

/** Lets what is ready to run do so: requests, answers and the ends of programs. */
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** So much passes at once: what one step sets off is done before the next. */
const STEP_MS = 20;

export interface Clock {
  /** Moves the clock on. */
  pass(ms: number): Promise<void>;
  /** Moves the clock on until `work` is done, and answers what it gave. */
  until<T>(work: Promise<T>): Promise<T>;
  /** The computer sleeps: the time is a later one at once, and no timer ran meanwhile. */
  sleep(ms: number): void;
  /** Gives the computer's own clock back. */
  stop(): void;
}

export function stillClock(): Clock {
  mock.timers.enable({
    apis: ["setTimeout", "setInterval", "Date"],
    now: Date.now() + 60 * 60_000,
  });
  // Cleared at the end: Node takes a timer of the next clock out for one that this clock left, which
  // `fetch` clears later.
  const made: NodeJS.Timeout[] = [];
  const later = globalThis.setTimeout;
  globalThis.setTimeout = ((...of: Parameters<typeof later>) => {
    const timer = later(...of);
    made.push(timer);
    return timer;
  }) as typeof later;
  const pass = async (ms: number) => {
    await turn();
    for (let left = ms; left > 0; left -= STEP_MS) {
      mock.timers.tick(Math.min(left, STEP_MS));
      await turn();
    }
  };
  return {
    pass,
    until: async (work) => {
      let over = false;
      const end = () => {
        over = true;
      };
      work.then(end, end);
      while (!over && !testOver()?.aborted) await pass(STEP_MS);
      return work;
    },
    sleep: (ms) => mock.timers.setTime(Date.now() + ms),
    stop: () => {
      for (const timer of made) clearTimeout(timer);
      mock.timers.reset();
    },
  };
}

/** Asks until the answer is `so`, and gives it; fails naming `what` if it never is. */
export async function once<T>(
  ask: () => T | Promise<T>,
  so: (now: T) => boolean,
  what: string,
): Promise<T> {
  const late = performance.now() + waitMs();
  for (;;) {
    const now = await ask();
    if (so(now)) return now;
    if (performance.now() > late || testOver()?.aborted) {
      throw new Error(`never happened: ${what}; the last answer was ${JSON.stringify(now)}`);
    }
    await turn();
  }
}
