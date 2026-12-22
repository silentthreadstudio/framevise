/**
 * `styleframes/plan.json`: the moments the art director wants stills of, each rendered in the
 * film's formats from the film's own compositions.
 */
import { z } from "zod";
import { TextLine } from "../api/api.ts";
import { Slug } from "./common.ts";

export const StyleframeMoment = z.strictObject({
  /** Names the folder `styleframes/<id>/`. */
  id: Slug,
  /** A beat of a film cut from beats, or a window of a one-composition film. */
  beat: Slug,
  /** Seconds from the start of that beat or window, as a cue's `t` is. */
  t: z.number().nonnegative(),
  why: TextLine,
});
export type StyleframeMoment = z.infer<typeof StyleframeMoment>;

export const StyleframePlan = z.strictObject({
  moments: z
    .array(StyleframeMoment)
    .min(1)
    .superRefine((moments, ctx) => {
      // One pass: a file of 1 MiB holds some 26,000 moments, and the engine waits while they are read.
      const seen = new Set<string>();
      moments.forEach(({ id }, i) => {
        if (seen.has(id)) {
          ctx.addIssue({ code: "custom", path: [i, "id"], message: "another moment has this id" });
        }
        seen.add(id);
      });
    }),
});
export type StyleframePlan = z.infer<typeof StyleframePlan>;
