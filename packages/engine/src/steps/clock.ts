/**
 * The clock of the open step. It runs from the answer that opened the step until the step is shown,
 * and stands still while nobody works on it or the computer sleeps. All of it is read from the
 * journal's times, so that a restart of the engine changes nothing. It refuses nothing: `timeLine`
 * tells the Director what the time means for the work.
 */
import { STEP_IDS, STEP_NAMES, type StepClock, type StepId, StepLimits } from "@framevise/spec";
import { readFilmJson } from "../film/read.ts";
import type { Journal } from "../journal/index.ts";
import { STEPS } from "./order.ts";
import { sizeIn } from "./size.ts";

/** From this share of the limit on, the step is brought to its end. */
const ENDS = 2 / 3;

/** How many milliseconds of `from` to `to` the clock stood still. */
function stood(rows: ReturnType<Journal["host"]>, from: number, to: number): number {
  let sum = 0;
  let since: number | undefined;
  /** Until when it is counted: the computer may have slept in a time when nobody worked. */
  let counted = from;
  const until = (end: number) => {
    if (since === undefined) return;
    sum += Math.max(0, Math.min(end, to) - Math.max(since, counted));
    counted = Math.max(counted, end);
    since = undefined;
  };
  for (const { row } of rows) {
    if (row.what === "still") since ??= Date.parse(row.at);
    if (row.what === "goes") until(Date.parse(row.at));
  }
  until(to);
  return sum;
}

/** Whether the last row that speaks of the clock says that it stands still. */
export const standsStill = (rows: ReturnType<Journal["host"]>): boolean =>
  rows.findLast(({ row: { what } }) => what === "still" || what === "goes")?.row.what === "still";

/** The clock of the open `step`; undefined where an earlier framevise did not write its times down. */
export function clockOf(
  journal: Journal,
  film: string,
  step: StepId,
  minutes: number | false,
  now = Date.now(),
): StepClock | undefined {
  const rows = journal.host(film);
  const answer = journal.decisions(film).at(-1);
  const began = rows.find(({ row }) => row.what === "began")?.row;
  const opened = answer?.decision.at ?? (began?.what === "began" ? began.at : undefined);
  if (opened === undefined) return undefined;
  // Shown again before the answer, it is still the user who has it.
  const shown = journal
    .submissions(film)
    .find(({ seq, stage }) => stage.id === step && stage.shown && seq > (answer?.seq ?? -1));
  const end = shown ? shown.stage.shown?.at : new Date(now).toISOString();
  if (end === undefined) return undefined;
  const [from, to] = [Date.parse(opened), Date.parse(end)];
  const used = Math.max(0, to - from - stood(rows, from, to));
  const limited = minutes !== false && answer?.decision.verdict !== "changes";
  return {
    used: Math.floor(used / 1_000),
    ...(limited ? { limit: minutes * 60 } : {}),
    running: !shown && !standsStill(rows),
    at: new Date(now).toISOString(),
  };
}

/** The minutes that `step` of the film in `dir` may take; `wrong`: film.json cannot be followed. */
export function limitOf(dir: string, step: StepId): { minutes: number | false; wrong?: string } {
  const minutes = STEPS[step].minutes[sizeIn(dir) ?? "small"];
  let limits: unknown;
  try {
    limits = (readFilmJson(dir, "film.json") as { limits?: unknown } | null)?.limits;
  } catch {
    // Half written, or gone: who needs the file says so.
  }
  if (limits === undefined) return { minutes };
  const read = StepLimits.safeParse(limits);
  if (read.success) return { minutes: read.data[step] ?? minutes };
  return {
    minutes,
    wrong:
      '"limits" in film.json cannot be read, so the usual ones count. For example: ' +
      `"limits": { "explore": 25, "cut": false }, by the names ${STEP_IDS.join(", ")}.`,
  };
}

const MARK = "time-";
/** Whether `id`, among those of the notes, is a mark of the clock. */
export const isMark = (id: string): boolean => id.startsWith(MARK);

/**
 * What the Director is told once without asking: that two thirds of the time are over, and that all
 * of it is. The limit is in the name, so that one which the user changed is told as well.
 */
export function markOf(step: StepId, { used, limit }: StepClock): string | undefined {
  if (limit === undefined || used < limit * ENDS) return undefined;
  return `${MARK}${step}-${used < limit ? "ends" : "over"}-${limit / 60}`;
}

/** What the Director reads of the time; undefined where there is nothing to say. */
export function timeLine(
  step: StepId,
  state: "open" | "waiting" | "changes",
  { used, limit }: StepClock,
): string | undefined {
  const spent = Math.floor(used / 60);
  if (state === "changes") {
    const far = spent > 0 ? ` It took ${inMinutes(spent)} so far.` : "";
    return `This round of changes has no limit of its own: the time you tell the user counts.${far}`;
  }
  const name = `Time for ${STEP_NAMES[step]}`;
  if (limit === undefined) {
    return state === "waiting"
      ? undefined
      : `${name}: ${inMinutes(spent)} so far. The user wants no limit here.`;
  }
  const time = `${name}: ${spent} of ${inMinutes(limit / 60)}.`;
  if (state === "waiting") return `${time} The clock stands still while the user has it.`;
  if (used >= limit) {
    return (
      `${time} The time is over: show what is there now, and name what is missing in "weak". ` +
      "Nothing that was made is thrown away."
    );
  }
  if (used < limit * ENDS) return time;
  return `${time} Begin nothing new: put together what is ready, and show it in time.`;
}

const inMinutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;
