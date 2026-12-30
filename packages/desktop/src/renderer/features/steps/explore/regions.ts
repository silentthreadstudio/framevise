/**
 * What lies together on the table: one region for each question the team works on, with every kind of
 * find in it, then the kinds of those that answer none, and what he brought himself.
 */
import type { RoomHelper, RoomQuestion } from "@framevise/spec";
import {
  GROUPS,
  type Group,
  groupName,
  isOn,
  looksOf,
  type Sign,
  signOf,
  type Thing,
} from "./things.ts";

export interface Region {
  /** The question itself, or the kind: its place is kept by it. */
  key: string;
  title: string;
  /** What the team knows so far, or his own idea. */
  said?: string | undefined;
  /** It is asked of him, and waits for his words. */
  his?: boolean;
  sign: Sign;
  /** Absent for a question. */
  kind?: Group | undefined;
  /** In the order they came. */
  things: readonly Thing[];
  /** Those at work for it now. */
  helpers: readonly RoomHelper[];
}

const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];

/**
 * The question that somebody works on. The team does not say it, so it is read from what is known: the
 * find he was sent because of, the words of his task, or that finds of his kind are in one question
 * alone. Undefined where none of these tells it.
 */
export function questionFor(
  { from, task, brings, question }: Pick<RoomHelper, "from" | "task" | "brings" | "question">,
  questions: readonly RoomQuestion[],
  things: readonly Thing[],
): string | undefined {
  // What its brief says wins over anything read from its words.
  const own = questions.find((one) => one.question === question);
  if (own) return own.question;
  const because = questions.find(({ finds }) => from !== undefined && finds.includes(from));
  if (because) return because.question;
  const said = new Set(wordsOf(task));
  const named = questions
    .map(({ question }) => ({
      question,
      shared: new Set(wordsOf(question).filter((word) => said.has(word))).size,
    }))
    .sort((a, b) => b.shared - a.shared);
  const [first, second] = named;
  if (first && first.shared > (second?.shared ?? 0)) return first.question;
  const kinds = new Map(things.map(({ id, kind }) => [id, kind]));
  const same = questions.filter(({ finds }) => finds.some((id) => kinds.get(id) === brings));
  return brings && same.length === 1 ? same[0]?.question : undefined;
}

export function regionsOf(
  things: readonly Thing[],
  questions: readonly RoomQuestion[] = [],
  helpers: readonly RoomHelper[] = [],
): Region[] {
  const on = things.filter(isOn);
  const asked = new Map(
    questions.flatMap(({ question, finds }) => finds.map((id) => [id, question])),
  );
  const at = helpers.map((helper) => {
    const question = questionFor(helper, questions, things);
    return { helper, question, kind: question ? undefined : (helper.brings ?? "inspiration") };
  });
  const own: Region[] = questions.map(({ question, answer, forHim, why }) => {
    const some = on.filter(({ id }) => asked.get(id) === question);
    const theirs = at.filter((one) => one.question === question).map(({ helper }) => helper);
    return {
      ...{ key: question, title: question, said: answer ?? why, things: some, helpers: theirs },
      ...(forHim && !answer ? { his: true } : {}),
      sign: signOf(some[0]?.kind ?? theirs[0]?.brings ?? "fact"),
    };
  });
  for (const kind of [...GROUPS.map(([id]) => id), "yours"] as Group[]) {
    const some = on.filter((one) => one.kind === kind && !asked.has(one.id));
    const theirs = at.filter((one) => one.kind === kind).map(({ helper }) => helper);
    if (some.length + theirs.length === 0) continue;
    own.push({
      ...{ key: `kind ${kind}`, kind, title: groupName(kind), sign: signOf(kind) },
      ...{ things: some, helpers: theirs },
      said: kind === "yours" ? some[0]?.line : undefined,
    });
  }
  return own;
}

/** Where a find stands among those of its question: the lower, the sooner it is shown. */
export type Ranks = ReadonlyMap<string, number>;

/** What comes later stands behind those he sees already. */
export const LATER = 9;

/**
 * What he likes and what a film grew from, then what can be seen or heard, then words; last what he
 * said no to. It is asked when he comes and when he opens or closes a region, so that a like never
 * moves the card under his hand.
 */
export function ranksOf(things: readonly Thing[], grown: ReadonlySet<string>): Ranks {
  return new Map(
    things.map((one) => {
      const { id, mark, failed } = one;
      const rank = failed
        ? 4
        : mark === "no"
          ? 3
          : mark === "like" || grown.has(id)
            ? 0
            : looksOf(one).length > 0 || one.files.length > 0
              ? 1
              : 2;
      return [id, rank];
    }),
  );
}
