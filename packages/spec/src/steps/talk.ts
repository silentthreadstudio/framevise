/**
 * What the Director says to the user in the app between two rounds: an answer to a message of his, or
 * a question. With it may come ideas, which are the versions of a place in the film. None of it shows
 * a step, asks for a yes or takes one.
 */
import { z } from "zod";
import { FilePath, Slug, TextLine, VISIBLE } from "../film/common.ts";
import { StepId } from "./sheet.ts";

/** The longest answer, in letters. */
export const TALK_MAX = 1_000;
export const IDEAS_MIN = 2;
export const IDEAS_MAX = 3;

/** One idea as the Director's small file names it. */
export const IdeaWritten = z
  .strictObject({
    id: Slug,
    title: TextLine.max(40),
    /** A picture or a clip of it. */
    file: FilePath,
    /** The seconds of the film on show that it stands for. */
    from: z.number().nonnegative().optional(),
    to: z.number().positive().optional(),
    /** The one the Director would take. */
    suggested: z.literal(true).optional(),
  })
  .refine(({ from, to }) => (from === undefined) === (to === undefined), {
    path: ["to"],
    message: 'and "from" go together: write both, or neither',
  })
  .refine(({ from = 0, to }) => to === undefined || to > from, {
    path: ["to"],
    message: "has to be later than from",
  });
export type IdeaWritten = z.infer<typeof IdeaWritten>;

/** The small file: a list of ideas. */
export const IdeasFile = z.array(IdeaWritten).min(IDEAS_MIN).max(IDEAS_MAX);
export type IdeasFile = z.infer<typeof IdeasFile>;

/** One version of a place in the film, kept for good: he can take it later too. */
export const Idea = z.strictObject({
  /** Its own in the whole film: `NoteAt.idea` names it so. */
  id: Slug,
  title: TextLine,
  /** The copy, which stays as it was. */
  file: FilePath,
  from: z.number().nonnegative().optional(),
  to: z.number().nonnegative().optional(),
  suggested: z.literal(true).optional(),
  /** As measured. */
  w: z.int().positive().optional(),
  h: z.int().positive().optional(),
  seconds: z.number().positive().optional(),
  sound: z.boolean().optional(),
});
export type Idea = z.infer<typeof Idea>;

/** One thing the Director said. */
export const TeamAnswer = z.strictObject({
  id: Slug,
  /** The note it answers; absent of a question or a word of his own. */
  note: Slug.optional(),
  step: StepId,
  /** The round on show then, if the step had one. */
  round: z.int().positive().optional(),
  at: z.iso.datetime({ offset: true }),
  /** Who said it, by the name in the host: `fv-director`. */
  by: z.string().min(1),
  words: z.string().max(TALK_MAX).regex(VISIBLE, "must have a visible character"),
  ideas: z.array(Idea).min(IDEAS_MIN).max(IDEAS_MAX).optional(),
  /**
   * It is being changed now: what came of it comes with the next round. Words after such an answer
   * are news of that change, and have it too.
   */
  now: z.literal(true).optional(),
});
export type TeamAnswer = z.infer<typeof TeamAnswer>;

/** `framevise answer`. */
export const TeamAnswerRequest = z.strictObject({
  /** The film's folder, absolute. */
  film: z.string().min(1),
  note: z.string().min(1).optional(),
  words: z.string().min(1),
  /** The file with the ideas, in the film's folder. */
  ideas: z.string().min(1).optional(),
  now: z.literal(true).optional(),
});
export type TeamAnswerRequest = z.infer<typeof TeamAnswerRequest>;

export const TeamAnswered = z.strictObject({
  film: Slug,
  answer: TeamAnswer,
  lines: z.array(z.string()),
});
export type TeamAnswered = z.infer<typeof TeamAnswered>;
