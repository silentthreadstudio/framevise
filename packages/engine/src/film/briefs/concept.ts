import { CONCEPT_MIN_OPTIONS, ConceptOption } from "@framevise/spec";

const fields = Object.keys(ConceptOption.shape).join(", ");

export const BRIEF: readonly string[] = [
  "First compare bar, medium and limits. If they clash, ask the owner one question and write nothing.",
  "Keep the user's subject and words. Options differ in what carries the film, not in colour.",
  "Each option has a point of view: a take, a finding or a lesson, not a list of facts.",
  "Use real material first. Invent no facts, products or quotes.",
  "The technique carries the subject (D78); the medium is the simplest that explains it (D65).",
  `Write concepts.md, and concept.json as {"options": […]}, at least ${CONCEPT_MIN_OPTIONS} (D87).`,
  `Every option fills: ${fields}.`,
  "Each field is one line of text, except id (words joined by -) and material (a list).",
  "material: real footage, images, data or recordings the film will show; [] when there are none.",
  'Each item is {"what", "path"} or {"what", "url"}; a path is a file in the film folder.',
  "At submit, offer each option: --option <id>=<sentence>.",
];
