/**
 * The user's comments and what became of each. A comment is a note of theirs that is no press and
 * was not closed: on a thing that was shown, to the team while it works, or the words with their
 * answer, which are kept as a note whose id begins with `w-`. Each one sent since the Director
 * showed something last has its entry in the `came` of what is shown next, or that is refused.
 */
import type { Note, Sheet, Submission } from "@framevise/spec";
import { RefusalError } from "../process/refusal.ts";

export const isComment = (note: Note): boolean => !note.where.at?.mark && note.state !== "closed";

/** The id of the words that came with an answer, against the `n-` of the other notes. */
export const WORDS_ID = "w";
export const isWords = (note: Note): boolean => note.id.startsWith(`${WORDS_ID}-`);

/**
 * The `seq` of the last round that the Director showed, at its first time; -1 before the first.
 * `own` says which rows count.
 */
export function lastShowOf(
  rows: readonly { seq: number; stage: Submission }[],
  own: (stage: Submission) => boolean,
): number {
  const first = new Map<string, number>();
  for (const { seq, stage } of rows) {
    if (!stage.shown || !own(stage)) continue;
    const key = `${stage.id} ${stage.shown.round}`;
    if (!first.has(key)) first.set(key, seq);
  }
  return Math.max(-1, ...first.values());
}

/**
 * The comments that wait for their entry in the next show, in the order they were sent: every message
 * that is still open, and the others sent since `last`, the round before. A note to the team that is
 * no message does not hold up a step's first round, which answers what came with a yes; from the
 * second on it counts since `before`, the last round of another step, so that one sent before the
 * first round is not lost.
 */
export function dueIn(
  notes: readonly { seq: number; note: Note }[],
  { last, before, first }: { last: number; before: number; first: boolean },
): Note[] {
  const sent = new Map<string, number>();
  const now = new Map<string, Note>();
  for (const { seq, note } of notes) {
    if (!sent.has(note.id)) sent.set(note.id, seq);
    now.set(note.id, note);
  }
  return [...now.values()].filter((note) => {
    if (!isComment(note) || note.state !== "open") return false;
    if (note.message) return true;
    if (last < 0) return false;
    const at = sent.get(note.id) ?? 0;
    if (note.to !== "team") return at > last;
    return !first && at > before;
  });
}

/** One entry of `came`, as a sheet writes it. */
export const cameExample = (id: string) =>
  `{ "note": "${id}", "done": true, "what": "What you did, in a few words" }`;

/**
 * Refuses a sheet that names a comment nobody wrote, leaves one of `due` without its entry, or says
 * of one that it is done where what it is about is `asItWas`: a helper may say so without having
 * made anything. `told` says a comment with its place.
 */
export function checkCame(
  { came = [] }: Sheet,
  notes: readonly Note[],
  due: readonly Note[],
  {
    name,
    path,
    told,
    asItWas,
  }: { name: string; path: string; told(note: Note): string; asItWas(note: Note): boolean },
): void {
  const known = new Set(notes.map(({ id }) => id));
  const misses = came
    .filter(({ note }) => !known.has(note))
    .map(({ note }) => ({ message: `In "came": no comment of the user has the id "${note}".` }));
  const answered = new Set(came.map(({ note }) => note));
  const open = due.filter(({ id }) => !answered.has(id));
  misses.push(...open.map((note) => ({ message: told(note) })));
  for (const { note: id, done } of came) {
    const note = done ? notes.findLast((one) => one.id === id) : undefined;
    if (!note || !asItWas(note)) continue;
    misses.push({
      message: `In "came", "${id}" is said to be done, and what it is about is the same file as before, byte for byte. Look at it. Have it made again and look once more; or, if it should stay, write "done": false and say why.`,
    });
  }
  const [first] = open;
  if (misses.length === 0) return;
  throw new RefusalError({
    error: "validation",
    message: first
      ? `${name} cannot be shown yet: the user wrote what ${path} does not answer. Add to "came" one entry for each, with "why" where it is not done: "came": [${cameExample(first.id)}]`
      : `${name} cannot be shown yet: ${path} has to be corrected.`,
    misses,
  });
}
