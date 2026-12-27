/**
 * How much of the whole film is drawn while it is being made. A clip of the film from its first
 * second counts; the time that is left is said only once the measured speed holds steady.
 */
import type { Job, RoomWork } from "@framevise/spec";
import { DRAWN_SHARE } from "../jobs/page-film.ts";

/** The speed is judged over two stretches of at least this long. */
const STRETCH_MS = 20_000;
/** The most of the past that says how fast it goes now. */
const PAST_MS = 4 * 60_000;
/** The two stretches may differ by this much, one over the other. */
const STEADY = 1.3;

interface Run {
  job: string;
  /** The film's length in seconds. */
  of: number;
  progress: number;
  /** When it was how far, oldest first. */
  seen: { at: number; progress: number }[];
}

export interface Making {
  /** `job` makes all `seconds` of `film`. */
  begins(film: string, job: string, seconds: number): void;
  /** Hears of every change of a job. */
  saw(film: string, job: Job, at?: number): void;
  of(film: string): RoomWork["making"];
}

export function openMaking(): Making {
  const runs = new Map<string, Run>();
  return {
    begins: (film, job, of) => {
      runs.set(film, { job, of, progress: 0, seen: [] });
    },
    saw(film, job, at = Date.now()) {
      const run = runs.get(film);
      if (run?.job !== job.id) return;
      if (job.status !== "running" && job.status !== "queued") {
        runs.delete(film);
        return;
      }
      const { progress = 0 } = job;
      // Made once more from its start: what it took before says nothing.
      if (progress < run.progress) run.seen = [];
      run.progress = progress;
      if (progress === 0 || at - (run.seen.at(-1)?.at ?? 0) < 1_000) return;
      run.seen = [...run.seen.filter((one) => at - one.at <= PAST_MS), { at, progress }];
    },
    of(film) {
      const run = runs.get(film);
      if (!run) return undefined;
      const { of, progress, seen } = run;
      const left = leftOf(seen);
      return {
        seconds: Math.min(of, Math.floor((progress / DRAWN_SHARE) * of)),
        of,
        ...(left === undefined ? {} : { left }),
      };
    },
  };
}

/** The seconds that are left; undefined while the speed is not known well enough to say. */
function leftOf(seen: Run["seen"]): number | undefined {
  const [first, last] = [seen[0], seen.at(-1)];
  if (!first || !last || last.at - first.at < 2 * STRETCH_MS) return undefined;
  const half = (first.at + last.at) / 2;
  const middle = seen.findLast(({ at }) => at <= half);
  if (!middle || middle === first) return undefined;
  const speed = (from: Run["seen"][number], to: Run["seen"][number]) =>
    (to.progress - from.progress) / (to.at - from.at);
  const [before, now] = [speed(first, middle), speed(middle, last)];
  if (!(before > 0 && now > 0) || Math.max(before / now, now / before) > STEADY) return undefined;
  return Math.round((1 - last.progress) / now / 1_000);
}
