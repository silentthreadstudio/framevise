/**
 * `styleframes/plan.json`: the moments the art director wants stills of, each rendered in the
 * film's formats: from the film's own compositions or, in a row with a `look`, from that look of
 * the scene. The rows with a `look` show the one moment in 2 or 3 looks, for the user to pick from.
 */
import { z } from "zod";
import { TextLine } from "../api/api.ts";
import { Slug } from "./common.ts";

export const StyleframeMoment = z.strictObject({
  /** Names the folder `styleframes/<id>/`. */
  id: Slug,
  /** Draws the scene from `looks/<look>/`, a painted copy of its folder. The row's `id` is the same. */
  look: Slug.optional(),
  /** A beat of a film cut from beats, or a window of a one-composition film. */
  beat: Slug,
  /** Seconds from the start of that beat or window, as a cue's `t` is. */
  t: z.number().nonnegative(),
  why: TextLine,
});
export type StyleframeMoment = z.infer<typeof StyleframeMoment>;

/** How many looks of the one moment the user picks from. */
const LOOKS = [2, 3] as const;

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
      const looks = moments.flatMap((moment, i) =>
        moment.look === undefined ? [] : [{ i, ...moment }],
      );
      const [first] = looks;
      if (!first) return;
      const [least, most] = LOOKS;
      if (looks.length < least || looks.length > most) {
        const message = `the moment is shown in ${least} or ${most} looks, and ${looks.length} ${looks.length === 1 ? "is" : "are"} planned`;
        ctx.addIssue({ code: "custom", message });
      }
      for (const { i, id, look, beat, t } of looks) {
        const wrong = (field: string, message: string) =>
          ctx.addIssue({ code: "custom", path: [i, field], message });
        if (id !== look) wrong("id", `the row of a look has the look's name as its id: ${look}`);
        const same = `every look shows the one moment, ${first.beat} at ${first.t} s`;
        if (beat !== first.beat) wrong("beat", same);
        if (t !== first.t) wrong("t", same);
      }
    }),
});
export type StyleframePlan = z.infer<typeof StyleframePlan>;
