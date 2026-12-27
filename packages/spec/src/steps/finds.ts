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
  /** The page it was found on. */
  source: z
    .string()
    .regex(/^https?:\/\/[^\s"<>\\]+$/, "must be the whole address of a page, https://…")
    .optional(),
  /** Whether it may be used, in words. */
  licence: TextLine.max(200).optional(),
  /** Who of the team found it. */
  who: Slug.optional(),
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

export const RoomTable = z.strictObject({
  /** What the team looks for: the heading of `explore.md`. */
  look: TextLine.max(200).optional(),
  finds: z.array(RoomFind),
});
export type RoomTable = z.infer<typeof RoomTable>;
