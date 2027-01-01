/**
 * The timers of one length that the code under test begins, which are over when the test says so: a
 * limit or a wait of the product, on a machine of any speed. Other timers go on by themselves. Give
 * `stop` to a `finally`.
 */
export interface Timers {
  /** How many were begun so far. */
  count(): number;
  /** Resolves once the `nth` is begun, the first being 1. */
  begun(nth: number): Promise<void>;
  /** Ends all that run now, as if their time were over. */
  ring(): void;
  stop(): void;
}

/** The longest that `setTimeout` keeps. */
const NEVER_MS = 2 ** 31 - 1;

/** Takes the timers of `ms` over. Those that `own` names keep to the clock, after `ownMs`. */
export function timersOf(ms: number, own: (nth: number) => boolean = () => false, ownMs = ms) {
  const [begin, clear] = [globalThis.setTimeout, globalThis.clearTimeout];
  const running = new Map<unknown, () => void>();
  const waiting: { nth: number; told: () => void }[] = [];
  let count = 0;
  globalThis.setTimeout = ((fn: () => void, delay?: number, ...rest: []) => {
    if (delay !== ms) return begin(fn, delay, ...rest);
    const kept = own(++count);
    const timer = begin(fn, kept ? ownMs : NEVER_MS);
    if (!kept) running.set(timer, fn);
    for (const w of waiting) if (w.nth === count) w.told();
    return timer;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((timer?: NodeJS.Timeout) => {
    running.delete(timer);
    clear(timer);
  }) as typeof clearTimeout;
  const end = () => {
    const ended = [...running];
    running.clear();
    for (const [timer] of ended) clear(timer as NodeJS.Timeout);
    return ended;
  };
  return {
    count: () => count,
    begun: (nth) =>
      count >= nth ? Promise.resolve() : new Promise((told) => waiting.push({ nth, told })),
    ring: () => {
      for (const [, fn] of end()) fn();
    },
    stop: () => {
      end();
      [globalThis.setTimeout, globalThis.clearTimeout] = [begin, clear];
    },
  } satisfies Timers;
}
