/**
 * `critique/rounds/<animatic|beat|film>/<n>.json`: one round of polishing, from 0. A viewer scores
 * what was made and names its three weakest moments; the next round says how each was redone and
 * which version stayed. The engine reads these before it shows the owner anything (its
 * `film/polish.ts`); it cannot tell whether a score was honest.
 */
import { z } from "zod";
import { Slug, TextLine } from "./common.ts";

/** The parts of the scorecard. `other` is for what the viewer finds beside them. */
export const PolishPart = z.enum([
  "argument",
  "animation",
  "transitions",
  "shapes",
  "look",
  "sound",
  "reading",
  "other",
]);
export type PolishPart = z.infer<typeof PolishPart>;

/** What is polished, by the name of its folder in `critique/rounds/`. */
export const PolishPlace = z.enum(["animatic", "beat", "film"]);
export type PolishPlace = z.infer<typeof PolishPlace>;

/** The parts each round must score. An animatic has no look yet, and only basic sound. */
export const POLISH_PARTS: Record<PolishPlace, readonly PolishPart[]> = {
  animatic: ["argument", "transitions", "shapes", "reading"],
  beat: ["argument", "animation", "transitions", "shapes", "look", "sound", "reading"],
  film: ["argument", "animation", "transitions", "shapes", "look", "sound", "reading"],
};

/** The score every part must reach when no other film was scored beside this one. */
export const POLISH_MEASURE = 8;
/** How many weak moments a round names. */
export const POLISH_WEAKEST = 3;

const Score = z.int().min(1).max(10);
const Seconds = z.number().nonnegative();

export const PolishRound = z.strictObject({
  /** The number in the file's name. */
  round: z.int().nonnegative(),
  /** `maker`: the host has no agents, so whoever made the film judged it. */
  by: z.enum(["viewer", "maker"]),
  /** The film it was compared with. */
  beside: TextLine.nullish(),
  scores: z.array(
    z.strictObject({
      part: PolishPart,
      score: Score,
      /** The second that shows it. */
      at: Seconds,
      why: TextLine,
      /** The score of the film beside it in this part. */
      beside: Score.nullish(),
    }),
  ),
  weakest: z.array(
    z.strictObject({
      id: Slug,
      /** One scene, or the two of a join. */
      scenes: z.array(Slug).min(1).max(2),
      from: Seconds,
      to: Seconds,
      part: PolishPart,
      why: TextLine,
    }),
  ),
  /** One for each weak moment of the round before, by its id; none in round 0. */
  redone: z
    .array(
      z.strictObject({
        id: Slug,
        change: TextLine,
        /** `old`: the new version was worse, so its files went back. */
        kept: z.enum(["new", "old"]),
        why: TextLine,
      }),
    )
    .nullish(),
  /** Why polishing ends here; null while it goes on. `asked`: the owner said to show it now. */
  stop: z.enum(["at the measure", "no gain", "asked"]).nullish(),
  /**
   * With `no gain`, the step to go back to and why the cause lies there. With `asked`, the owner's
   * own words in `why`, and no step.
   */
  cause: z
    .strictObject({
      step: z.enum(["research", "concept", "script", "styleframes", "beat"]).nullish(),
      why: TextLine,
    })
    .nullish(),
});
export type PolishRound = z.infer<typeof PolishRound>;
