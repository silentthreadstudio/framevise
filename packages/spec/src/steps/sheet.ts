/**
 * The six steps of a new film and the one sheet that each of them shows the user. The Director
 * writes `show/<step>.json`, `framevise show` checks it and copies what it names, and the app reads
 * that copy.
 */
import { z } from "zod";
import { FilePath, FormatId, Slug, TextLine, VISIBLE } from "../film/common.ts";

export const StepId = z.enum(["intent", "explore", "plan", "looks", "moment", "cut"]);
export type StepId = z.infer<typeof StepId>;

/** The steps in order: the first runs first. */
export const STEP_IDS = StepId.options;

/** What the user reads in place of an id, in the app and from the Director. */
export const STEP_NAMES: Record<StepId, string> = {
  intent: "Intent",
  explore: "Explore",
  plan: "Film Plan",
  looks: "Look",
  moment: "Big moment",
  cut: "Film",
};

/** Whether a film with these stages, in this order, goes through the six steps. */
export const inSteps = (stages: readonly string[]): boolean => stages.join() === STEP_IDS.join();

/** Words over several lines with something on them to read. */
const Words = z.string().max(8_000).regex(VISIBLE, "must have a visible character");

/** One of the answers the user picks from. */
export const SheetAnswer = z.strictObject({
  id: Slug,
  title: TextLine,
  line: TextLine,
  /** Its picture or clip. */
  file: FilePath.optional(),
});
export type SheetAnswer = z.infer<typeof SheetAnswer>;

/** One thing found outside: a song, a font, a picture, a fact. */
export const SheetFound = z.strictObject({
  title: TextLine,
  line: TextLine,
  file: FilePath.optional(),
  /** The page it was found on. */
  source: z
    .string()
    .regex(/^https?:\/\/[^\s"<>\\]+$/, "must be the whole address of a page, https://…")
    .optional(),
  licence: TextLine.optional(),
});
export type SheetFound = z.infer<typeof SheetFound>;

/** The sheet of every step. The engine says which fields and how many answers a step takes. */
export const Sheet = z.strictObject({
  /** What the user reads first, in plain words; Markdown. */
  say: Words,
  answers: z.array(SheetAnswer).max(3).optional(),
  found: z.array(SheetFound).max(40).optional(),
  /** What the Director finds weak, with its second. */
  weak: Words.optional(),
  /** The one question. */
  ask: TextLine.optional(),
  /** Intent: the film's title and the shape of its picture. */
  title: TextLine.max(200).optional(),
  format: FormatId.optional(),
  /** Film Plan: the page that holds the film in rows. */
  page: FilePath.optional(),
  /** Look: the same clips settle the big moment too. */
  alsoMoment: z.boolean().optional(),
  /** Film: the whole film. */
  file: FilePath.optional(),
  /** Film: the user's own words that ask for a film without sound. */
  silent: Words.optional(),
});
export type Sheet = z.infer<typeof Sheet>;

/** What the engine measured of a shown picture, clip or sound. */
export const ShownMedia = z.strictObject({
  path: FilePath,
  w: z.int().positive().optional(),
  h: z.int().positive().optional(),
  seconds: z.number().positive().optional(),
  /** Whether a clip has sound. */
  sound: z.boolean().optional(),
});
export type ShownMedia = z.infer<typeof ShownMedia>;

/**
 * What a step showed the user in one round. Every path in it is of a copy in `shown/<step>/<n>/`,
 * so it stays as it was while the makers write on.
 */
export const Shown = z.strictObject({
  /** 1 for the first time the step is shown. */
  round: z.int().positive(),
  sheet: Sheet,
  media: z.array(ShownMedia),
});
export type Shown = z.infer<typeof Shown>;

/** What a note on a new film is about: the step it was shown in, and an answer or a row of it. */
export const NoteAt = z.strictObject({
  step: StepId,
  /** The round it was read in; the engine fills it. */
  round: z.int().positive().optional(),
  /** The id of an answer. */
  answer: Slug.optional(),
  /** A row of the film plan's table, from 1; its head is not counted. */
  row: z.int().positive().optional(),
  /** While the team works: one of the pictures and clips it saved (`RoomWork.files`). */
  file: FilePath.optional(),
});
export type NoteAt = z.infer<typeof NoteAt>;
