import { CONCEPT_MIN_OPTIONS, ConceptOption } from "@framevise/spec";

const fields = Object.keys(ConceptOption.shape).join(", ");

export const BRIEF: readonly string[] = [
  "First compare bar, medium and limits. If they clash, ask the owner one question and write nothing.",
  "Keep the user's subject. Given only references or a technique: fresh subjects, not their own.",
  'Options differ. Each has a point of view. carrier: what stays, what changes it, why; or "nothing stays, because".',
  "Use real material first. Invent no facts, products or quotes unless the user asks for fiction.",
  "Pick techniques from the fv-techniques index, or name your own with a reason. Say why (D78).",
  "medium: what each part is made with, and why that is the simplest that explains it (D65).",
  `Write concepts.md and concept.json ({"options": […]}, at least ${CONCEPT_MIN_OPTIONS}); offer every option: --option <id>=<sentence>.`,
  `Fill: ${fields}.`,
  "Each field is one line of text, except id (words joined by -) and material (a list).",
  "material: real footage, images, data or recordings the film will show; [] when there are none.",
  'Each item is {"what", "path"} or {"what", "url"}; a path is a file in the film folder.',
  "Before submit: the fv-concept critic (critic: {by: critic|author, failed: [{question, why}] or []}), sketches.",
];
