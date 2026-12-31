/**
 * The talk of a step in the order of time: what the Director said when he showed it, what he wrote
 * and how far it got, the answers with their ideas, and what became of what was promised. Nothing
 * here is guessed: what nobody told is not said.
 */
import type {
  CameAt,
  Idea,
  RoomFilmResponse,
  RoomTalk,
  SheetAsked,
  StepId,
  TeamAnswer,
} from "@framevise/spec";
import type { Comment, Round } from "./comments.ts";
import { question, triesMoments } from "./model.ts";

type Shown = Extract<RoomTalk, { what: "shown" }>;

/** What became of a change that was promised. */
export interface Promised {
  state: "now" | "done" | "notdone" | "went";
  /** Where it went, where nobody wrote what became of it. */
  went?: string | undefined;
  what?: string | undefined;
  why?: string | undefined;
  at?: CameAt | undefined;
}

export type Said =
  | {
      kind: "shown";
      key: string;
      shown: Shown;
      /** It is the round on screen: its question is the one that waits for him. */
      last: boolean;
      asked: readonly (SheetAsked & { number: number })[];
      own: readonly string[];
    }
  | {
      kind: "mine";
      key: string;
      comment: Comment;
      /** The version that he takes with it. */
      idea?: Idea | undefined;
      /** What came of it is said under his own words, for no answer says it. */
      tells: boolean;
    }
  | {
      kind: "answer";
      key: string;
      answer: TeamAnswer;
      /** The number of the message it answers, where that does not stand right above it. */
      to?: number | undefined;
      promised?: Promised | undefined;
    };

/** All ideas that a step was ever given, by their id. */
export const ideasOf = (detail: RoomFilmResponse): ReadonlyMap<string, Idea> =>
  new Map(
    (detail.talk ?? [])
      .flatMap((one) => (one.what === "answer" ? (one.answer.ideas ?? []) : []))
      .map((idea) => [idea.id, idea]),
  );

/** An engine that keeps no talk still has the rounds: what was said when each was shown. */
function shownIn(detail: RoomFilmResponse, step: StepId): Shown[] {
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  return [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])].flatMap(
    ({ shown }) => {
      if (!shown) return [];
      const { say, weak, ask } = shown.sheet;
      const { round, at } = shown;
      return [
        {
          ...{ what: "shown" as const, step, round, say },
          ...(at ? { at } : {}),
          ...(weak ? { weak } : {}),
          ...(ask ? { ask } : {}),
        },
      ];
    },
  );
}

/** Beside a clip of several moments the page has no room for its question: it stands in the talk. */
function asksOf(detail: RoomFilmResponse, { step, round, ask }: Shown): string | undefined {
  if (ask || step !== "moment") return ask;
  const row = detail.gates.find(({ gate }) => gate.stage === step);
  const all = [...(row?.earlier ?? []), ...(row?.submission ? [row.submission] : [])];
  const sheet = all.find(({ shown }) => shown?.round === round)?.shown?.sheet;
  return sheet && triesMoments(sheet) ? question(step, sheet) : undefined;
}

export function talkOf(of: {
  detail: RoomFilmResponse;
  step: StepId;
  rounds: readonly Round[];
}): Said[] {
  const { detail, step, rounds } = of;
  const ideas = ideasOf(detail);
  const comments = rounds.flatMap(({ comments }) => comments);
  const byKey = new Map(comments.map((one) => [one.key, one]));
  const told = (detail.talk ?? []).filter((one) =>
    one.what === "shown"
      ? one.step === step
      : one.what === "answer"
        ? one.answer.step === step
        : byKey.has(one.note),
  );
  const talk = told.some(({ what }) => what === "shown")
    ? told
    : [...shownIn(detail, step), ...told];
  const last = Math.max(0, ...talk.flatMap((one) => (one.what === "shown" ? [one.round] : [])));
  const answers = talk.flatMap((one) => (one.what === "answer" ? [one.answer] : []));
  /** The newest word that promised a change, for each note. */
  const promises = new Map<string, string>();
  for (const { id, note, now, ideas } of answers) {
    if (!note) continue;
    if (now) promises.set(note, id);
    // The ideas are what was promised.
    else if (ideas) promises.delete(note);
  }
  const answered = new Set(answers.flatMap(({ note }) => (note ? [note] : [])));

  const mine = (comment: Comment): Said => ({
    kind: "mine",
    key: comment.key,
    // An answer is more than that it was read.
    comment:
      answered.has(comment.key) && ["sent", "onit"].includes(comment.state)
        ? { ...comment, state: "answered" }
        : comment,
    idea: comment.on?.at.idea === undefined ? undefined : ideas.get(comment.on.at.idea),
    tells:
      comment.state === "answered"
        ? !answered.has(comment.key)
        : ["done", "notdone"].includes(comment.state) && !promises.has(comment.key),
  });

  const said = new Set<string>();
  const all: Said[] = [];
  /** Those that the talk does not name: they stand with the round they were written on. */
  const left = (round: number) => {
    for (const comment of rounds.find((one) => one.round === round)?.comments ?? []) {
      if (said.has(comment.key) || ["unsent", "sending"].includes(comment.state)) continue;
      if (detail.talk?.some((one) => one.what === "note" && one.note === comment.key)) continue;
      said.add(comment.key);
      all.push(mine(comment));
    }
  };
  let round = 0;
  for (const one of talk) {
    if (one.what === "shown") {
      if (round > 0) left(round);
      round = one.round;
      const of = rounds.find((some) => some.round === round);
      const ask = asksOf(detail, one);
      const shown = ask ? { ...one, ask } : one;
      all.push({
        ...{ kind: "shown", key: `round-${round}`, shown, last: round === last },
        ...{ asked: of?.asked ?? [], own: of?.own ?? [] },
      });
    } else if (one.what === "note") {
      const comment = byKey.get(one.note);
      if (!comment) continue;
      said.add(comment.key);
      all.push(mine(comment));
    } else {
      const { answer } = one;
      const comment = answer.note ? byKey.get(answer.note) : undefined;
      const promised =
        answer.now && answer.note && promises.get(answer.note) === answer.id
          ? became(comment)
          : undefined;
      const to = all.at(-1)?.key === answer.note ? undefined : comment?.number;
      all.push({ kind: "answer", key: answer.id, answer, to, promised });
    }
  }
  for (const one of rounds) left(one.round);
  for (const comment of comments) if (!said.has(comment.key)) all.push(mine(comment));
  return all;
}

function became(comment: Comment | undefined): Promised {
  const { state, what, why, at, went } = comment ?? {};
  if (state === "done" || state === "notdone") return { state, what, why, at };
  return state === "went" ? { state, went } : { state: "now" };
}

/** Of these ideas the one that he took last, also while it is on its way. */
export function takenOf(ideas: readonly Idea[], said: readonly Said[]): string | undefined {
  const own = new Set(ideas.map(({ id }) => id));
  return said
    .flatMap((one) => (one.kind === "mine" && one.comment.state !== "unsent" ? [one.comment] : []))
    .map(({ on }) => (on?.at.use ? on.at.idea : undefined))
    .findLast((id) => id !== undefined && own.has(id));
}

/** The newest ideas of the round on screen wait for him while he has taken none of them. */
export const picksWait = (said: readonly Said[]): boolean => {
  const from = said.findLastIndex(({ kind }) => kind === "shown");
  const last = said
    .slice(from + 1)
    .findLast((one) => one.kind === "answer" && (one.answer.ideas?.length ?? 0) > 0);
  return last?.kind === "answer" && takenOf(last.answer.ideas ?? [], said) === undefined;
};

/** How many of his messages nobody has answered, or were promised and have not come yet. */
export const openOf = (said: readonly Said[]): number => {
  const promised = new Set(
    said.flatMap((one) =>
      one.kind === "answer" && one.promised?.state === "now" ? [one.answer.note] : [],
    ),
  );
  return said.filter(
    (one) =>
      one.kind === "mine" &&
      (["sending", "sent", "onit"].includes(one.comment.state) || promised.has(one.comment.key)),
  ).length;
};
