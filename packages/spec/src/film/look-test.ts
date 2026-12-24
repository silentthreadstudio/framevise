/**
 * The early test of a look: a cut of the approved film with the look painted on it. The agent says
 * from where to where in `look/test/plan.json`; the engine judges what was made of it and writes
 * what the owner is told.
 */
import { z } from "zod";
// Nothing of `api/` here: job rows and submissions use these shapes, which would close a circle.
import { FilePath, FormatId, Slug, TextLine } from "./common.ts";

/** The longest a line of the test that the owner reads may be, in characters. */
export const LOOK_TEST_LINE_MAX = 500;
const Said = TextLine.max(LOOK_TEST_LINE_MAX, `must be at most ${LOOK_TEST_LINE_MAX} characters`);

/** A moment: a scene, and seconds from its start. */
const CutPoint = z.strictObject({ beat: Slug, t: z.number().nonnegative() });

export const LookTestPlan = z.strictObject({
  from: CutPoint,
  /** Not in the test; everything between the two is. */
  to: CutPoint,
  /** The agent's word that the test failed, and what it offers instead. */
  failed: z.strictObject({ why: Said, instead: Said }).optional(),
});
export type LookTestPlan = z.infer<typeof LookTestPlan>;

/**
 * What the owner is told of the early test, the same on every surface. The sentences hold text the
 * film's files wrote, as it is: whatever prints them escapes it.
 */
export const EarlyTest = z.strictObject({
  told: z.array(z.string().min(1)).min(1),
  /** The video, by its path in the film; none when there is nothing to play. */
  path: FilePath.optional(),
  failed: z.literal(true).optional(),
});
export type EarlyTest = z.infer<typeof EarlyTest>;

/** What a render's job row says of its drawing: the frames it drew, not those it had kept. */
export const Drew = z.strictObject({
  frames: z.number().int().nonnegative(),
  /** From when its first process could start, so waiting in line is not in it. */
  ms: z.number().nonnegative(),
  of: z.strictObject({ beat: Slug, format: FormatId, picture: z.string().min(1) }).optional(),
});
export type Drew = z.infer<typeof Drew>;
