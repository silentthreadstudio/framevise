/**
 * The clock of the open step. It runs from the answer that opened the step until the step is shown,
 * and again while the team works on what the user wrote about it. It stands still while nobody works
 * on it or the computer sleeps. All of it is read from the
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

/** One round of work on a step, and when it was worked on: until now where `to` is missing. */
interface Round {
  /** Why: the step was opened, he answered with changes, or he wrote while it waited for him. */
  of: "opened" | "changes" | "comments";
  spans: { from: number; to?: number }[];
}

/** The rounds of the open `step`, oldest first. The last is of comments while it waits for him. */
function roundsOf(journal: Journal, film: string, step: StepId): Round[] {
  const rows = journal.host(film);
  const mine = `${film}.${step}`;
  const decisions = journal.decisions(film);
  const opener = decisions.findLast(
    ({ gate_id, decision }) => gate_id !== mine && decision.verdict === "approve",
  );
  const after = opener?.seq ?? -1;
  const began = rows.find(({ row }) => row.what === "began")?.row;
  const opened = opener?.decision.at ?? (began?.what === "began" ? began.at : undefined);

  type Event = {
    seq: number;
    what: "shown" | "changes" | "approve" | "works" | "rests";
    at: number;
  };
  const events: Event[] = [];
  for (const { seq, gate_id, decision } of decisions) {
    if (gate_id !== mine) continue;
    events.push({ seq, what: decision.verdict, at: Date.parse(decision.at) });
  }
  let round: number | undefined;
  for (const { seq, stage } of journal.submissions(film)) {
    // One that was filled in is there again, and was shown when it was there first.
    if (stage.id !== step || !stage.shown || stage.shown.round === round) continue;
    round = stage.shown.round;
    events.push({ seq, what: "shown", at: Date.parse(stage.shown.at ?? "") });
  }
  for (const { seq, row } of rows) {
    if (row.what !== "works" && row.what !== "rests") continue;
    events.push({ seq, what: row.what, at: Date.parse(row.at) });
  }

  const all: Round[] = [
    { of: "opened", spans: opened === undefined ? [] : [{ from: Date.parse(opened) }] },
  ];
  for (const { what, at } of events.sort((a, b) => a.seq - b.seq).filter((e) => e.seq > after)) {
    const last = all.at(-1);
    const span = last?.spans.at(-1);
    const works = span !== undefined && span.to === undefined;
    if (what === "works") {
      if (!works && last?.of === "comments") last.spans.push({ from: at });
      continue;
    }
    if (what === "rests" && last?.of !== "comments") continue;
    if (works) span.to = at;
    if (what === "changes") all.push({ of: "changes", spans: [{ from: at }] });
    if (what === "shown" || what === "approve") all.push({ of: "comments", spans: [] });
  }
  return all;
}

/** Since when the open `step` is worked on while it waits for the user; undefined while it is not. */
export function worksSince(journal: Journal, film: string, step: StepId): number | undefined {
  const last = roundsOf(journal, film, step).at(-1);
  const span = last?.of === "comments" ? last.spans.at(-1) : undefined;
  return span?.to === undefined ? span?.from : undefined;
}

/**
 * The clock of the open `step`; undefined where an earlier framevise did not write its times down.
 * `asked`: what the user wrote about it waits for what comes of it.
 */
export function clockOf(
  journal: Journal,
  film: string,
  step: StepId,
  minutes: number | false,
  now = Date.now(),
  asked = false,
): StepClock | undefined {
  const rows = journal.host(film);
  const rounds = roundsOf(journal, film, step);
  const last = rounds.at(-1);
  const waits = last?.of === "comments";
  const works = last?.spans.at(-1)?.to === undefined && last?.spans.length !== 0;
  // Answered in words, with nothing shown again, it is as it was before he wrote.
  const comments = waits && last.spans.length > 0 && (works || asked);
  const of = comments ? last : rounds.findLast((one) => one.of !== "comments");
  if (!of || of.spans.length === 0) return undefined;
  const usedIn = ({ spans }: Round) =>
    spans.reduce(
      (sum, { from, to = now }) => sum + Math.max(0, to - from - stood(rows, from, to)),
      0,
    );
  const used = usedIn(of);
  if (Number.isNaN(used)) return undefined;
  const counted = rounds.filter(({ spans }) => spans.length > 0);
  const sum = counted.reduce((ms, one) => ms + usedIn(one), 0);
  const kept = rows.some(({ row }) => row.what === "began" && row.rounds);
  return {
    used: Math.floor(used / 1_000),
    ...(minutes !== false && of.of === "opened" ? { limit: minutes * 60 } : {}),
    ...(comments ? { comments } : {}),
    ...(kept && counted.length > 1 && !Number.isNaN(sum)
      ? { all: { used: Math.floor(sum / 1_000), rounds: counted.length } }
      : {}),
    running: (!waits || works) && !standsStill(rows),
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
  { used, limit, comments, all }: StepClock,
): string | undefined {
  const spent = Math.floor(used / 60);
  const sum =
    all && all.used >= 60
      ? ` All ${all.rounds} rounds of the step together: ${inMinutes(Math.floor(all.used / 60))}.`
      : "";
  if (state === "changes" || comments) {
    const far = spent > 0 ? ` It took ${inMinutes(spent)} so far.` : "";
    return `This round of changes has no limit of its own: the time you tell the user counts.${far}${sum}`;
  }
  const name = `Time for ${STEP_NAMES[step]}`;
  if (limit === undefined) {
    if (state === "waiting") return sum ? `${name}:${sum}` : undefined;
    return `${name}: ${inMinutes(spent)} so far. The user wants no limit here.`;
  }
  const time = `${name}: ${spent} of ${inMinutes(limit / 60)}.${sum}`;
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
