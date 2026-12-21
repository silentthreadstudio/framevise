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
  material: z.array(ConceptMaterial).min(1),
  technique: TextLine,
  medium: TextLine,
  bar: TextLine,
  limits: TextLine,
  drivenBy: TextLine,
});
export type ConceptOption = z.infer<typeof ConceptOption>;

export const CONCEPT_MIN_OPTIONS = 1;

export const Concept = z.strictObject({
  options: z.array(ConceptOption).min(CONCEPT_MIN_OPTIONS),
});
export type Concept = z.infer<typeof Concept>;
