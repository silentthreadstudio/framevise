/**
 * What the team finds in Explore. Each find is one small file, `finds/<id>.json`, which whoever found
 * it writes: the app shows it on the table within seconds, and nobody has to show a step for it.
 */
import { z } from "zod";
import { FilePath, Slug, TextLine } from "../film/common.ts";
import { FindMark, ShownMedia } from "./sheet.ts";

/** What a find is: each kind has a group of its own on the table. */
export const FindKind = z.enum([
  "film",
  "inspiration",
  "test",
  "picture",
  "song",
  "voice",
  "font",
  "fact",
]);
export type FindKind = z.infer<typeof FindKind>;

/** What he reads in two seconds, in letters: a few words under it, and one line; of a fact the claim. */
export const FIND_WORDS = { title: 40, fact: 70, line: 60 } as const;

/**
 * The longest question of the team, the longest answer to it, and the longest reason why one is put
 * to the user, in letters.
 */
export const QUESTION_MAX = 60;
export const ANSWER_MAX = 240;
export const WHY_MAX = 140;

export const Find = z.strictObject({
  kind: FindKind,
  /** What the user reads under it; of a fact the fact itself, or its number. */
  title: TextLine.max(120),
  /** What it is good for in this film, or what a number counts. */
  line: TextLine.max(300).optional(),
  /** All that is to say of it, for him who opens it. */
  text: z.string().trim().min(1).max(1500).optional(),
  /** What there is to look at or to hear. */
  file: FilePath.optional(),
  /** More pictures of the same thing: moments of a clip, or the films of one group. */
  more: z.array(FilePath).min(1).max(8).optional(),
  /** Who made it. */
  by: TextLine.max(120).optional(),
  /**
   * The page it was found on, or the file or folder of this Mac: the find's file may hold the whole
   * path, and the room tells only its last two parts, such as `art/rats.png`.
   */
  source: z
    .string()
    .max(2000)
    .regex(
      /^(?:https?:\/\/[^\s"<>\\]+|[^/\n~][^/\n]*(?:\/[^/\n]+)?)$/,
      "must be the whole address of a page, https://…, or a file or folder of this Mac, from / or ~",
    )
    .optional(),
  /** Whether it may be used, in words. */
  licence: TextLine.max(200).optional(),
  /** Who of the team found it. */
  who: Slug.optional(),
  /** The question of the team that it helps to answer: "Which new name?" */
  question: TextLine.max(QUESTION_MAX).optional(),
  /** The find that it was made or looked for because of. */
  from: Slug.optional(),
  /** Of a song: the seconds the film would use. */
  use: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
  /** Why its source did not open. */
  failed: TextLine.max(200).optional(),
});
export type Find = z.infer<typeof Find>;

/** One find as the room tells it, in the order they were first saved. */
export const RoomFind = z.strictObject({
  id: Slug,
  /** The files that it names and that are there. */
  find: Find,
  /** What was measured of them. */
  media: z.array(ShownMedia),
  /** The picture its page shows of itself, where the find names nothing to look at. */
  preview: ShownMedia.optional(),
  /** When it was written last. */
  at: z.iso.datetime({ offset: true }),
  /** What it was when it first came: it keeps its place on the table by that. */
  first: z.strictObject({
    kind: FindKind,
    files: z.int().nonnegative(),
    w: z.int().positive().optional(),
    h: z.int().positive().optional(),
  }),
  mark: FindMark.exclude(["none"]).optional(),
  /** It was taken away again: its place stays empty. */
  gone: z.literal(true).optional(),
});
export type RoomFind = z.infer<typeof RoomFind>;

/** A question that the team works on, in the order of `explore.md`; those named by finds alone come last. */
export const RoomQuestion = z.strictObject({
  question: TextLine.max(QUESTION_MAX),
  /** What the team knows so far, in one line. */
  answer: TextLine.max(ANSWER_MAX).optional(),
  /** It is put to the user: only he can answer it. Every other question is the team's own. */
  forHim: z.literal(true).optional(),
  /** Why he is asked, in one line. */
  why: TextLine.max(WHY_MAX).optional(),
  /** The ids of its finds, in the order of the table. One that is gone is not among them. */
  finds: z.array(Slug),
});
export type RoomQuestion = z.infer<typeof RoomQuestion>;

export const RoomTable = z.strictObject({
  /** What the team looks for: the heading of `explore.md`. */
  look: TextLine.max(200).optional(),
  /** Absent where nobody wrote one down. A find with none is in no question. */
  questions: z.array(RoomQuestion).min(1).optional(),
  finds: z.array(RoomFind),
});
export type RoomTable = z.infer<typeof RoomTable>;
