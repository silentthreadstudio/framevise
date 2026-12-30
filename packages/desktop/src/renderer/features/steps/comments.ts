/**
 * His comments on a step, round by round, as the panel and the box say them: what he wrote, on what,
 * whether it arrived and what came of it. Nothing here is guessed: with no answer of the Director,
 * a comment says only how far it got.
 */
import {
  type CameAt,
  type Note,
  type NoteAt,
  type RoomFilmResponse,
  type RoomSubmission,
  type Sheet,
  type SheetAsked,
  StepId,
} from "@framevise/spec";
import { type Draft, isWhole, type Mark } from "../../shared/review/draft.ts";
import { clock } from "../../shared/words.ts";
import { inOrder, placeOf } from "./model.ts";
import { onNow } from "./plan/order.ts";

/** Any letter, an accent on its way to one, or a sign that a sentence starts with. */
export const WRITES = /^(?:\p{L}|[¿¡“"'(]|Dead)$/u;

/** What became of each comment of his, and what the Director changed by itself. */
export function cameOf(sheet: Sheet | undefined) {
  return { came: sheet?.came ?? [], own: sheet?.own ?? [] };
}

/**
 * `unsent`: it is only here. `sending`, `sent`, `onit`: on its way, arrived, the Director has read
 * it. `has`: a later round was shown and says nothing of it.
 */
export type State =
  "unsent" | "sending" | "sent" | "onit" | "has" | "answered" | "done" | "notdone";

export const STATE_WORDS: Record<State, string> = {
  unsent: "Not sent yet",
  sending: "Sending",
  sent: "Sent",
  onit: "On it",
  has: "The Director has it",
  answered: "The Director answered",
  done: "Done",
  notdone: "Not done",
};

/** A comment on its way, from the press until the engine tells it itself. */
export interface Flying {
  key: string;
  mark: Mark;
  step: StepId;
  id?: string | undefined;
  arrived: boolean;
  /** How many answers there were when it was pressed. */
  decisions: number;
}

export interface Comment {
  key: string;
  /** The number it has here, on the thing and on the line of time. */
  number: number;
  /** "at 0:51, on the words". */
  where: string;
  text: string;
  state: State;
  what?: string | undefined;
  why?: string | undefined;
  at?: CameAt | undefined;
  /** Of one that is only here: to change or take back. */
  mark?: Mark | undefined;
  /** Written about a version that is gone. */
  before?: boolean | undefined;
  /** What it is on, for its picture. */
  on?: { at: NoteAt; time?: number | undefined } | undefined;
}

export interface Round {
  round: number;
  /** When he answered it. */
  when?: string | undefined;
  comments: Comment[];
  /** What the Director changed by itself, on the round that shows it. */
  own: string[];
  /** What it says came of what he asked, where it says so for all and not for each. */
  asked: readonly SheetAsked[];
}

const rowOf = (detail: RoomFilmResponse, step: StepId) =>
  detail.gates.find(({ gate }) => gate.stage === step);

/** Every round of a step that was shown, oldest first. */
function shownOf(detail: RoomFilmResponse, step: StepId): NonNullable<RoomSubmission["shown"]>[] {
  const row = rowOf(detail, step);
  return [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])].flatMap(
    ({ shown }) => (shown ? [shown] : []),
  );
}

const answersTo = (detail: RoomFilmResponse, step: StepId) =>
  detail.decisions.filter(({ gate_id }) => gate_id === `${detail.film}.${step}`);

/** What the team does now on a step: nothing, or it works on it. */
export function teamHas(detail: RoomFilmResponse, step: StepId): boolean {
  if (detail.stage !== step) return false;
  const gate = rowOf(detail, step)?.gate;
  return gate?.status !== "pending" || !rowOf(detail, step)?.submission?.shown;
}

/** The round that new comments belong to: the one being made, else the one on screen. */
export function roundNow(detail: RoomFilmResponse, step: StepId): number {
  const shown = shownOf(detail, step).at(-1)?.round ?? 0;
  const again = teamHas(detail, step) && answersTo(detail, step).length >= shown;
  return Math.max(1, again && shown > 0 ? shown + 1 : shown);
}

const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/** Where a comment is, in a few words. */
export function where(
  {
    at,
    time,
    region,
    on,
  }: { at?: NoteAt | undefined; time?: number | undefined } & {
    region?: unknown;
    on?: string | undefined;
  },
  sheet: Sheet,
): string {
  const named = on ?? (at ? placeOf(at, sheet, []) : undefined);
  const parts = [
    ...(time === undefined ? [] : [`at ${clock(time)}`]),
    ...(named && named !== clock(time ?? -1) ? [`on ${named}`] : []),
    ...(region ? ["on one area"] : []),
  ];
  return parts.join(", ") || "on all of it";
}

/** Where a comment of his that waits is. */
export function markWhere(mark: Mark, sheet: Sheet, order?: Draft["order"]): string {
  if (isWhole(mark)) return "on all of it";
  // Its second may be another by now: he moved it, or one before it.
  if (mark.at.moment !== undefined && order && sheet.moments) {
    return `at ${onNow(sheet.moments, order.put, { of: mark.at.moment, time: mark.time })}`;
  }
  if (mark.at.moment !== undefined && mark.on) return `at ${mark.on}`;
  // With one clip on screen its second says it all.
  if (mark.time !== undefined && (sheet.answers?.length ?? 0) < 2) {
    return where({ time: mark.time, region: mark.region }, sheet);
  }
  return mark.region ? `on ${mark.on ?? "this"}` : lower(`On ${mark.on ?? "this"}`);
}

/** His notes on a step that the engine has; what he pressed on a find is no comment. */
export const notesOn = (detail: RoomFilmResponse, step: StepId): Note[] =>
  detail.notes.filter(({ where: { at } }) => at?.step === step && !at.mark);

export interface ThreadOf {
  detail: RoomFilmResponse;
  step: StepId;
  /** Those that wait, on the step they will go to. */
  draft?: Draft | undefined;
  flying?: readonly Flying[] | undefined;
  /** The one in the field now: it is not yet one of the list. */
  writing?: string | undefined;
}

/** The comments of a step, round by round, the newest last. */
export function threadOf({ detail, step, draft, flying = [], writing }: ThreadOf): Round[] {
  const shown = shownOf(detail, step);
  const decisions = answersTo(detail, step);
  const now = roundNow(detail, step);
  const came = new Map(
    detail.gates
      .flatMap(({ gate }) => shownOf(detail, StepId.catch("cut").parse(gate.stage)))
      .flatMap(({ sheet }) => cameOf(sheet).came.map((one) => [one.note, one] as const)),
  );
  const sheetOf = (round: number): Sheet =>
    shown.find((one) => one.round === round)?.sheet ?? shown.at(-1)?.sheet ?? { say: "" };
  const notes = notesOn(detail, step);

  const stateOf = (note: Note, round: number): Pick<Comment, "state" | "what" | "why" | "at"> => {
    const answer = came.get(note.id);
    if (answer) {
      const { done, what, why, at } = answer;
      return { state: done ? "done" : "notdone", what, why, at };
    }
    // Answered with words and no word on whether it was done: the words say it.
    if (note.reply) return { state: "answered", what: note.reply };
    // A later round was shown, or the film went on: it is with the Director and said no more of.
    const later = round < (shown.at(-1)?.round ?? 0) || detail.stage !== step;
    if (later) return { state: "has" };
    // Read by the Director: it is at it. Until then it has only arrived.
    return { state: note.read ? "onit" : "sent" };
  };

  const all = new Map<number, Comment[]>();
  const put = (round: number, comment: Omit<Comment, "number">) => {
    const list = all.get(round) ?? [];
    list.push({ ...comment, number: list.length + 1 });
    all.set(round, list);
  };

  for (let round = 1; round <= now; round++) {
    const sheet = sheetOf(round);
    for (const note of notes) {
      // One to the team that names no round was written while the newest was made.
      if ((note.where.at?.round ?? now) !== round) continue;
      const { at, time, region } = note.where;
      put(round, {
        key: note.id,
        where: where({ at, time, region }, sheet),
        text: note.text,
        on: at && { at, time },
        ...stateOf(note, round),
      });
    }
    // Words on all of it that went as his answer's own.
    const words = decisions[round - 1]?.decision.note;
    // The engine gives them back as a note of their own too: they are said once.
    const given = notes.some(
      (note) => note.id.startsWith("w-") && (note.where.at?.round ?? now) === round,
    );
    if (words && !given) {
      const later = round < (shown.at(-1)?.round ?? 0) || detail.stage !== step;
      put(round, {
        key: `answer-${round}`,
        where: "on all of it",
        text: words,
        state: later ? "has" : "sent",
      });
    }
  }

  // Those on their way, until the engine tells them itself.
  const told = new Set(notes.map(({ id }) => id));
  const onWay = flying.filter(
    (one) =>
      one.step === step &&
      !(one.id && told.has(one.id)) &&
      !(one.id === undefined && one.arrived && decisions.length > one.decisions),
  );
  for (const { key, mark, arrived } of onWay) {
    put(now, {
      key,
      where: markWhere(mark, sheetOf(now), draft?.order),
      text: mark.text,
      state: arrived ? "sent" : "sending",
      on: mark,
    });
  }

  const flies = new Set(onWay.map(({ key }) => key));
  const waits = (draft?.marks ?? []).filter(
    (mark) => mark.was === undefined && mark.key !== writing && !flies.has(mark.key),
  );
  for (const mark of inOrder(waits)) {
    put(now, {
      key: mark.key,
      where: markWhere(mark, sheetOf(now), draft?.order),
      text: mark.text,
      state: "unsent",
      mark,
      on: mark,
    });
  }
  for (const word of draft?.earlier ?? []) {
    if (flies.has(word.key) || !word.at) continue;
    put(now, {
      key: word.key,
      where: word.on ? `on ${word.on}` : "on all of it",
      text: word.text,
      state: "unsent",
      before: true,
    });
  }

  const { own } = cameOf(shown.at(-1)?.sheet);
  const last = shown.at(-1)?.round;
  const answered = [...all.values()].flat().some(({ key }) => came.has(key));
  return Array.from({ length: now }, (_, i) => i + 1).flatMap((round) => {
    const comments = all.get(round) ?? [];
    const sheet = sheetOf(round);
    const says = round === last && !answered ? (sheet.asked ?? []) : [];
    const mine = round === last ? own : [];
    if (comments.length === 0 && says.length === 0 && mine.length === 0) return [];
    return [{ round, when: decisions[round - 1]?.decision.at, comments, own: mine, asked: says }];
  });
}

/** The number of the note in the field: the next of its round. */
export const nextNumber = (rounds: readonly Round[], now: number) =>
  (rounds.find(({ round }) => round === now)?.comments.length ?? 0) + 1;

/** The numbers that lie on the pictures and the line of time: those of the newest round. */
export function numbersIn(rounds: readonly Round[], now: number): Map<string, number> {
  return new Map(
    (rounds.find(({ round }) => round === now)?.comments ?? []).map((one) => [one.key, one.number]),
  );
}

const ANSWERED: ReadonlySet<State> = new Set(["done", "notdone", "answered"]);

/** What came of his last comments, in one line for the closed box. */
export function cameLine(rounds: readonly Round[]): string | undefined {
  const last = rounds.findLast(
    ({ comments, asked }) => asked.length > 0 || comments.some(({ state }) => ANSWERED.has(state)),
  );
  if (!last) return undefined;
  const answers = [
    ...last.comments.flatMap(({ state }) => (ANSWERED.has(state) ? [state] : [])),
    ...last.asked.map(({ done }): State => (done ? "done" : "notdone")),
  ];
  const count = (state: State) => answers.filter((one) => one === state).length;
  const [done, not, said] = [count("done"), count("notdone"), count("answered")];
  const many = (n: number) => `${n} ${n === 1 ? "comment is" : "comments are"}`;
  // With one of them answered in words alone, it is not known whether all of it was done.
  if (said > 0) return `${many(answers.length)} answered`;
  const first = done > 0 ? `${many(done)} done` : `${many(not)} not done`;
  return done > 0 && not > 0 ? `${first}, ${not} not` : first;
}

/** How far the newest of his comments that are on their way got, in one line. */
export function sentLine(rounds: readonly Round[]): { state: State; words: string } | undefined {
  const on = (rounds.at(-1)?.comments ?? []).filter(({ state }) =>
    ["sending", "sent", "onit"].includes(state),
  );
  if (on.length === 0) return undefined;
  const state = on.some((one) => one.state === "sending")
    ? "sending"
    : on.every((one) => one.state === "onit")
      ? "onit"
      : "sent";
  const many = on.length === 1 ? "comment" : "comments";
  return {
    state,
    words:
      state === "sending"
        ? `Sending ${on.length} ${many}`
        : state === "onit"
          ? `The Director has your ${many}`
          : `${on.length} ${many} sent`,
  };
}
