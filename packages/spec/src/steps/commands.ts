/**
 * What the Director's commands ask and get, on `POST /v0/steps/*`, and what `next` answers for a new
 * film. `lines` are the same answer in plain words, which the command prints without `--json`. No
 * answer holds an address or a key with which an agent could approve.
 */
import { z } from "zod";
import { Decision, Note, Verdict } from "../api/api.ts";
import { Slug } from "../film/common.ts";
import { StepClock } from "./clock.ts";
import { Shown, StepId } from "./sheet.ts";
import { FilmSize } from "./size.ts";

const Lines = z.array(z.string());
/** The film's folder, absolute. */
const FilmFolder = z.strictObject({ film: z.string().min(1) });

/** Where a new film stands. */
export const StepNow = z.strictObject({
  film: Slug,
  dir: z.string().min(1),
  /** The open step, or null once the film has its yes. */
  step: StepId.nullable(),
  /** `open`: it is made; `waiting`: it was shown; `changes`: he asked for changes; `done`. */
  state: z.enum(["open", "waiting", "changes", "done"]),
  /** The step as the user reads it. */
  name: z.string().optional(),
  /** The skill to open. */
  skill: z.string().optional(),
  /** What the user gets. */
  gets: z.string().optional(),
  /** The agents that may work. */
  who: z.array(z.string()),
  /** The steps that are closed until then, as the user reads them. */
  closed: z.array(z.string()),
  /** Of a step that is not done; absent where an earlier framevise began it. */
  clock: StepClock.optional(),
  /** How big the film is meant to be, once it was said. */
  size: FilmSize.optional(),
  lines: Lines,
});
export type StepNow = z.infer<typeof StepNow>;

export const StepShowRequest = FilmFolder.extend({ step: StepId });
export type StepShowRequest = z.infer<typeof StepShowRequest>;

export const StepShowResponse = z.strictObject({
  film: Slug,
  step: StepId,
  shown: Shown,
  /** Opens the step in the app. */
  link: z.string().min(1),
  /** What is worth telling, and refused nothing. */
  notes: z.array(z.string()),
  lines: Lines,
});
export type StepShowResponse = z.infer<typeof StepShowResponse>;

/** The user's yes, in his own words as he wrote them in the chat. */
export const StepYesRequest = FilmFolder.extend({
  step: StepId,
  words: z.string().min(1),
  pick: Slug.optional(),
  /** He brought this step along: its page is there, and it was not shown. */
  brought: z.boolean().optional(),
  /** Of an intent he brought along: how big the film is, which no row has asked him. */
  size: FilmSize.optional(),
});
export type StepYesRequest = z.infer<typeof StepYesRequest>;

export const StepChangeRequest = FilmFolder.extend({ step: StepId, words: z.string().min(1) });
export type StepChangeRequest = z.infer<typeof StepChangeRequest>;

/** What the user answered to the step last shown. */
export const StepAnswer = z.strictObject({
  film: Slug,
  step: StepId,
  verdict: Verdict,
  /** The decision as it is kept: his words, his pick and where they came from. */
  decision: Decision,
  /** The answer he picked, with its title. */
  pick: z.strictObject({ id: Slug, title: z.string() }).optional(),
  /** His notes on what was shown. */
  notes: z.array(Note),
  lines: Lines,
});
export type StepAnswer = z.infer<typeof StepAnswer>;

/** After `yes` and `change`: what was written down, and where the film stands now. */
export const StepWritten = z.strictObject({ answer: StepAnswer, now: StepNow });
export type StepWritten = z.infer<typeof StepWritten>;

export const StepWaitRequest = FilmFolder.extend({
  /** The longest the engine holds the request. */
  maxMs: z.int().positive().optional(),
  /** Waits for a note to the team instead of an answer, where no host brings one. */
  notes: z.literal(true).optional(),
});
export type StepWaitRequest = z.infer<typeof StepWaitRequest>;

export const StepWaitResponse = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("pending") }),
  z.strictObject({ status: z.literal("answered"), answer: StepAnswer }),
  z.strictObject({
    status: z.literal("notes"),
    say: z.string().min(1),
    /** It only says what became of a suggested tool: the user wrote nothing that needs an answer. */
    tool: z.literal(true).optional(),
  }),
]);
export type StepWaitResponse = z.infer<typeof StepWaitResponse>;

/** Which new film is meant in a folder that holds several: the one worked on last. */
export const StepWhichRequest = z.strictObject({ folder: z.string().min(1) });
export type StepWhichRequest = z.infer<typeof StepWhichRequest>;

export const StepWhichResponse = FilmFolder;
export type StepWhichResponse = z.infer<typeof StepWhichResponse>;
