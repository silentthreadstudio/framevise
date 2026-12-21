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

export const ConceptOption = z.strictObject({
  id: Slug,
  sentence: TextLine,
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

export const CONCEPT_MIN_OPTIONS = 1;

export const Concept = z.strictObject({
  options: z
    .array(ConceptOption)
    .min(CONCEPT_MIN_OPTIONS)
    .superRefine((options, ctx) => {
      options.forEach(({ id }, i) => {
        if (options.findIndex((o) => o.id === id) === i) return;
        ctx.addIssue({ code: "custom", path: [i, "id"], message: "another option has this id" });
      });
    }),
});
export type Concept = z.infer<typeof Concept>;
