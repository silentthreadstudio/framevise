/** `concept.json` (D87): each option's facts, stated beside the prose of `concepts.md`. */
import { z } from "zod";
import { TextLine } from "../api/api.ts";
import { FilePath, Slug } from "../film/common.ts";

/** Real material the option uses: a file in the film folder, or a url. */
export const ConceptMaterial = z
  .strictObject({ what: TextLine, path: FilePath.optional(), url: TextLine.optional() })
  .refine((m) => (m.path === undefined) !== (m.url === undefined), {
    message: "needs a path or a url, not both",
  });
export type ConceptMaterial = z.infer<typeof ConceptMaterial>;

/**
 * The questions of `skills/fv-concept/references/critic.md` and its `same` line, by its names.
 * `feeling` is a flag for the owner and fails no option.
 */
export const CRITIC_QUESTIONS = [
  "technique",
  "tension",
  "bar",
  "real",
  "only this subject",
  "whose subject",
  "feeling",
  "same",
] as const;

/** The longest reason, in characters: the owner reads it beside the option. */
export const CRITIC_WHY_MAX = 300;

const Why = TextLine.max(CRITIC_WHY_MAX, `must be at most ${CRITIC_WHY_MAX} characters`);

/** What was said of an option before the gate: by a separate critic, or by its own author. */
export const ConceptCritic = z.strictObject({
  by: z.enum(["critic", "author"]),
  /** Empty when the option passed. */
  failed: z.array(z.strictObject({ question: z.enum(CRITIC_QUESTIONS), why: Why })),
});
export type ConceptCritic = z.infer<typeof ConceptCritic>;

export const ConceptOption = z.strictObject({
  id: Slug,
  sentence: TextLine,
  /** What the viewer should feel. Required at submit, absent in a concept approved before. */
  feeling: TextLine.optional(),
  tension: TextLine,
  carrier: TextLine,
  grammar: TextLine,
  music: TextLine,
  /** Empty when the film will show no real material. */
  material: z.array(ConceptMaterial),
  technique: TextLine,
  medium: TextLine,
  bar: TextLine,
  limits: TextLine,
  drivenBy: TextLine,
});
export type ConceptOption = z.infer<typeof ConceptOption>;

/**
 * An option as `concept.json` holds it, with its critic: required at submit, absent in a concept
 * approved before it was asked for.
 */
const JudgedOption = ConceptOption.extend({ critic: ConceptCritic.optional() });

export const CONCEPT_MIN_OPTIONS = 1;

export const Concept = z.strictObject({
  options: z
    .array(JudgedOption)
    .min(CONCEPT_MIN_OPTIONS)
    .superRefine((options, ctx) => {
      // One pass: a file of 1 MiB holds thousands of options, and the engine waits meanwhile.
      const seen = new Set<string>();
      options.forEach(({ id }, i) => {
        if (seen.has(id)) {
          ctx.addIssue({ code: "custom", path: [i, "id"], message: "another option has this id" });
        }
        seen.add(id);
      });
    }),
});
export type Concept = z.infer<typeof Concept>;
