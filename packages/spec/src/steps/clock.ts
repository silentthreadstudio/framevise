/**
 * The time a step takes the team. The engine measures it; `framevise next`, the answers of `show` and
 * `wait`, and the app say it. A limit refuses nothing: at its end the step is shown as it is.
 */
import { z } from "zod";
import { StepId } from "./sheet.ts";

/** `limits` in film.json: other minutes for a step, or `false` for no limit. */
export const StepLimits = z.partialRecord(
  StepId,
  z.union([z.int().positive(), z.literal(false)], {
    error: "is a number of whole minutes, or false for no limit",
  }),
);
export type StepLimits = z.infer<typeof StepLimits>;

/** The clock of the open step, or of the round that is made on it since the user answered or wrote. */
export const StepClock = z.strictObject({
  /** The seconds that the team worked on it, at `at`. */
  used: z.int().nonnegative(),
  /** The seconds it may take. Absent: a later round, or the user switched the limit off. */
  limit: z.int().positive().optional(),
  /** It is of a round that follows his comments, while the step still waits for his answer. */
  comments: z.literal(true).optional(),
  /** All rounds of the step together, from the second on. Absent of a film from before it was kept. */
  all: z.strictObject({ used: z.int().nonnegative(), rounds: z.int().min(2) }).optional(),
  /** Whether it runs. It stands still while the user has the step, and while nobody works on it. */
  running: z.boolean(),
  /** When `used` was read: while it runs, what has passed since then comes on top. */
  at: z.iso.datetime({ offset: true }),
});
export type StepClock = z.infer<typeof StepClock>;
